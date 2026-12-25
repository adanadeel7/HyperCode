import dotenv from "dotenv";
import http from "http";
import path from "path";
import jwt from "jsonwebtoken";
import { Server, Socket } from "socket.io";
import app from "./src/app.js";
import connectDB from "./src/config/db.js"; 
import { Room } from "./src/models/Room.models.js";
import { User } from "./src/models/Users.models.js";
import {
    PQC_ALGORITHM,
    EncryptedPacket,
    generatePqcKeyPair,
    decapsulatePqcSecret,
    encryptJsonWithAesGcm,
    decryptJsonWithAesGcm,
} from "./src/utils/pqc.js";

dotenv.config();
const Port = process.env.PORT || 8000;

connectDB();

const allowedSocketOrigins = [
    process.env.FRONTEND_URL,
    "https://hypercodes.adancodes.dev",
    "https://hypercodes.adancodes.dev/",
    "https://hyper-code.vercel.app",
    "http://localhost:5173"
].filter(Boolean).map(url => (url as string).replace(/\/$/, ""));

const server = http.createServer(app);
const io = new Server(server, { 
    cors: { 
        origin: (origin, callback) => {
            if (!origin) return callback(null, true);
            const normalized = origin.replace(/\/$/, "");
            if (allowedSocketOrigins.includes(normalized)) {
                callback(null, true);
            } else {
                callback(null, false);
            }
        }, 
        methods: ["GET", "POST"],
        credentials: true
    }
});

function sanitizeFilename(filename: unknown): string {
    if (typeof filename !== "string") return "";
    return path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "").trim();
}

function parseCookies(cookieHeader?: string): Record<string, string> {
    const cookies: Record<string, string> = {};
    if (!cookieHeader) return cookies;

    for (const pair of cookieHeader.split(";")) {
        const idx = pair.indexOf("=");
        if (idx === -1) continue;
        const key = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        if (key) {
            cookies[key] = decodeURIComponent(val);
        }
    }
    return cookies;
}

interface AuthenticatedSocketUser {
    id: string;
    name: string;
    email: string;
}

interface AuthenticatedSocket extends Socket {
    data: {
        user?: AuthenticatedSocketUser;
        pqcSecretKey?: Uint8Array;
        pqcSecret?: Uint8Array;
    };
}

// Verify JWT (httpOnly cookie or short-lived handshake token) on every Socket.IO connection
io.use(async (socket: AuthenticatedSocket, next) => {
    try {
        const cookies = parseCookies(socket.handshake.headers.cookie);
        const authToken =
            typeof socket.handshake.auth?.token === "string"
                ? socket.handshake.auth.token
                : undefined;
        const token = cookies.token || authToken;

        if (!token) {
            return next(new Error("Authentication required"));
        }

        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
            return next(new Error("Server authentication configuration error"));
        }

        const decoded = jwt.verify(token, jwtSecret) as { id: string };
        const user = await User.findById(decoded.id).select("_id name email");

        if (!user) {
            return next(new Error("Authentication failed: user not found"));
        }

        socket.data.user = {
            id: user._id.toString(),
            name: user.name,
            email: user.email,
        };

        return next();
    } catch (err) {
        return next(new Error("Authentication failed: invalid or expired token"));
    }
});

const MAX_CODE_SIZE_BYTES = 200_000; // 200 KB per file
const MAX_FILES_PER_ROOM = 50;

const userSocketMap: Record<string, { roomId: string; userName: string; userId: string }> = {};
const saveTimeouts: Record<string, NodeJS.Timeout> = {};

function isAuthorizedInRoom(socket: AuthenticatedSocket, roomId: unknown): roomId is string {
    if (typeof roomId !== "string" || !roomId.trim()) return false;
    return socket.rooms.has(roomId) && userSocketMap[socket.id]?.roomId === roomId;
}

function getAllConnectedClients(roomId: string) {
    return Array.from(io.sockets.adapter.rooms.get(roomId) || []).map((socketId) => {
        return {
            socketId,
            userName: userSocketMap[socketId]?.userName,
        };
    });
}

io.on('connection', (socket: AuthenticatedSocket) => {
    const authUser = socket.data.user;
    if (!authUser) {
        socket.disconnect(true);
        return;
    }

    console.log(`Authenticated Socket Connected: ${socket.id} (${authUser.email})`);

    // Post-Quantum Cryptography (X25519 + ML-KEM-768) ephemeral key exchange
    try {
        const { publicKeyBase64, secretKey } = generatePqcKeyPair();
        socket.data.pqcSecretKey = secretKey;
        socket.emit("pqc-server-pubkey", {
            publicKey: publicKeyBase64,
            algorithm: PQC_ALGORITHM,
        });
    } catch (err) {
        console.error("Failed to initialize PQC key pair:", err);
    }

    socket.on("pqc-client-encapsulate", ({ cipherText }: { cipherText?: string }) => {
        if (typeof cipherText !== "string" || !socket.data.pqcSecretKey) return;
        try {
            const sharedSecret = decapsulatePqcSecret(cipherText, socket.data.pqcSecretKey);
            // Wipe ephemeral secret key immediately after decapsulation (forward secrecy)
            socket.data.pqcSecretKey.fill(0);
            delete socket.data.pqcSecretKey;

            socket.data.pqcSecret = sharedSecret;
            socket.emit("pqc-ready", { algorithm: PQC_ALGORITHM });
            console.log(`[PQC]: Quantum-safe channel active for socket ${socket.id} (${PQC_ALGORITHM})`);
        } catch (err) {
            console.error("PQC decapsulation failed:", err);
            socket.emit("pqc-error", { message: "Post-quantum handshake failed." });
        }
    });

    socket.on("join-room", async ({ roomId }: { roomId: string }) => {
        if (typeof roomId !== "string" || !roomId.trim()) {
            socket.emit("room-error", { message: "Invalid room ID." });
            return;
        }

        const defaultCode = `// Welcome to your persistent HyperCode workspace\nfunction init() {\n  console.log("Ready.");\n}\ninit();`;

        try {
            const roomData = await Room.findOne({ roomId });

            if (!roomData) {
                socket.emit("room-error", { message: "Workspace not found." });
                return;
            }

            const isOwner = roomData.owner?.toString() === authUser.id;
            const isMember = roomData.members?.some((m) => m.toString() === authUser.id);

            if (!isOwner && !isMember) {
                socket.emit("room-error", {
                    message: "Access denied: you do not have permission to join this workspace.",
                });
                return;
            }

            if (!roomData.files || roomData.files.length === 0) {
                const legacyCode = roomData.get('currentCode') || defaultCode;
                roomData.files = [{ name: "main.js", content: legacyCode, language: "javascript" }];
                roomData.activeFile = "main.js";
                await roomData.save();
                console.log(`Initialized default file for room: #${roomId}`);
            }

            userSocketMap[socket.id] = {
                roomId,
                userName: authUser.name,
                userId: authUser.id,
            };
            socket.join(roomId);

            const clients = getAllConnectedClients(roomId);

            io.to(roomId).emit("user-joined", {
                userName: authUser.name,
                socketId: socket.id,
                clients
            });

            socket.emit("room-joined-success", {
                clients,
                files: roomData.files,
                activeFile: roomData.activeFile || "main.js"
            });
        } catch (err) {
            console.error("Database room authorization error:", err);
            socket.emit("room-error", { message: "Failed to join workspace." });
        }
    });

    socket.on("code-change", (payload: { roomId: string; filename?: string; code?: string; encrypted?: EncryptedPacket }) => {
        const { roomId, encrypted } = payload || {};
        if (!isAuthorizedInRoom(socket, roomId)) return;

        let filename = payload.filename;
        let code = payload.code;

        if (encrypted) {
            if (!socket.data.pqcSecret) {
                console.warn(`Received encrypted code-change before PQC handshake completed on ${socket.id}`);
                return;
            }
            try {
                const decrypted = decryptJsonWithAesGcm<{ filename: string; code: string }>(
                    socket.data.pqcSecret,
                    encrypted
                );
                filename = decrypted.filename;
                code = decrypted.code;
            } catch (err) {
                console.error("Failed to decrypt PQC code-change packet:", err);
                return;
            }
        } else if (socket.data.pqcSecret) {
            // Reject plaintext downgrade once a PQC session key has been established
            console.warn(`Rejected plaintext code-change on PQC-protected socket ${socket.id}`);
            return;
        }

        const safeFilename = sanitizeFilename(filename);
        if (!safeFilename || typeof code !== "string") return;
        if (Buffer.byteLength(code, "utf8") > MAX_CODE_SIZE_BYTES) {
            socket.emit("room-error", { message: "File exceeds maximum allowed size (200 KB)." });
            return;
        }

        // Re-encrypt individually for each peer using their own unique PQC session key
        const roomSocketIds = io.sockets.adapter.rooms.get(roomId) || new Set<string>();
        for (const peerSocketId of roomSocketIds) {
            if (peerSocketId === socket.id) continue;
            const peerSocket = io.sockets.sockets.get(peerSocketId) as AuthenticatedSocket | undefined;
            if (!peerSocket) continue;

            if (peerSocket.data.pqcSecret) {
                const peerPacket = encryptJsonWithAesGcm(peerSocket.data.pqcSecret, {
                    filename: safeFilename,
                    code,
                });
                peerSocket.emit("code-update", { encrypted: peerPacket });
            } else {
                peerSocket.emit("code-update", { filename: safeFilename, code });
            }
        }

        const saveKey = `${roomId}_${safeFilename}`;

        if (saveTimeouts[saveKey]) {
            clearTimeout(saveTimeouts[saveKey]);
        }

        saveTimeouts[saveKey] = setTimeout(async () => {
            try {
                await Room.findOneAndUpdate(
                    { roomId, "files.name": safeFilename },
                    { $set: { "files.$.content": code } }
                );
                console.log(`[Autosave Success]: Code saved to MongoDB for file '${safeFilename}' in room #${roomId}`);
                delete saveTimeouts[saveKey];
            } catch (err) {
                console.error("Database background autosave exception:", err);
            }
        }, 2000); 
    });

    socket.on("create-file", async ({ roomId, filename, language }: { roomId: string; filename: string; language: string }) => {
        if (!isAuthorizedInRoom(socket, roomId)) return;

        const safeFilename = sanitizeFilename(filename);
        if (!safeFilename) return;

        try {
            const existingRoom = await Room.findOne({ roomId }).select("files.name");
            if (!existingRoom) return;
            if ((existingRoom.files?.length || 0) >= MAX_FILES_PER_ROOM) {
                socket.emit("room-error", { message: `Maximum file limit (${MAX_FILES_PER_ROOM}) reached for this workspace.` });
                return;
            }

            const newFile = { name: safeFilename, content: "", language: String(language || "javascript").slice(0, 30) };
            const room = await Room.findOneAndUpdate(
                { roomId, "files.name": { $ne: safeFilename } },
                { $push: { files: newFile } },
                { new: true }
            );
            if (room) {
                io.to(roomId).emit("file-created", newFile);
                console.log(`[File Created]: File '${safeFilename}' added to room #${roomId}`);
            }
        } catch (err) {
            console.error("Database create file exception:", err);
        }
    });

    socket.on("delete-file", async ({ roomId, filename }: { roomId: string; filename: string }) => {
        if (!isAuthorizedInRoom(socket, roomId)) return;

        const safeFilename = sanitizeFilename(filename);
        if (!safeFilename) return;

        try {
            const room = await Room.findOneAndUpdate(
                { roomId },
                { $pull: { files: { name: safeFilename } } },
                { new: true }
            );
            if (room) {
                let nextActive = room.activeFile;
                if (room.activeFile === safeFilename) {
                    nextActive = (room.files && room.files.length > 0) ? (room.files[0]?.name || "") : "";
                    room.activeFile = nextActive;
                    await room.save();
                }
                io.to(roomId).emit("file-deleted", { filename: safeFilename, nextActive });
                console.log(`[File Deleted]: File '${safeFilename}' removed from room #${roomId}`);
            }
        } catch (err) {
            console.error("Database delete file exception:", err);
        }
    });

    socket.on("select-file", async ({ roomId, filename }: { roomId: string; filename: string }) => {
        if (!isAuthorizedInRoom(socket, roomId)) return;

        const safeFilename = sanitizeFilename(filename);
        if (!safeFilename) return;

        try {
            await Room.findOneAndUpdate({ roomId }, { activeFile: safeFilename });
            socket.to(roomId).emit("file-selected", safeFilename);
        } catch (err) {
            console.error("Database select file exception:", err);
        }
    });

    socket.on("disconnecting", () => {
        const rooms = [...socket.rooms];
        
        rooms.forEach((roomId) => {
            const clientsAfterDisconnect = getAllConnectedClients(roomId).filter(
                (c) => c.socketId !== socket.id
            );

            socket.to(roomId).emit("user-left", {
                socketId: socket.id,
                userName: userSocketMap[socket.id]?.userName,
                clients: clientsAfterDisconnect
            });
        });

        delete userSocketMap[socket.id];
        if (socket.data.pqcSecret) {
            socket.data.pqcSecret.fill(0);
            delete socket.data.pqcSecret;
        }
        if (socket.data.pqcSecretKey) {
            socket.data.pqcSecretKey.fill(0);
            delete socket.data.pqcSecretKey;
        }
    });
});




server.listen(Port, () => { 
    console.log(`The Server is Running at Port: ${Port}`);
});
