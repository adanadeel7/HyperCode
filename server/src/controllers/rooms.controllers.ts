import crypto from "crypto";
import { Request, Response } from "express";
import { Room } from "../models/Room.models.js";
import { createRoomSchema } from "../schema/auth.schema.js";

async function getRooms(req: Request, res: Response) {
    const userid = req.user?._id;
    if (!userid) {
        return res.status(401).json({ success: false, message: "User authentication required" });
    }

    try {
        const rooms = await Room.find({
            $or: [
                { owner: userid },
                { members: userid }
            ]
        }).sort({ updatedAt: -1 });

        res.json({ success: true, rooms });
    } catch (error) {
        console.error("Failed to fetch rooms:", error);
        res.status(500).json({ success: false, message: "Failed to load workspaces" });
    }
}

async function createRooms(req: Request, res: Response) {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Not authorized" });
        }

        const parseResult = createRoomSchema.safeParse(req.body);
        if (!parseResult.success) {
            const errorMessage = parseResult.error.issues[0]?.message || "Invalid workspace input";
            return res.status(400).json({ success: false, message: errorMessage });
        }

        const roomId = crypto.randomUUID();
        const name = parseResult.data.name || "Untitled Workspace";

        const newRoom = await Room.create({
            roomId,
            name,
            owner: req.user._id
        });

        res.status(201).json({ success: true, room: newRoom });
    } catch (error) {
        console.error("Failed to create room:", error);
        res.status(500).json({ success: false, message: "Failed to create workspace" });
    }
}

async function deleteRoom(req: Request, res: Response) {
    try {
        const { roomId } = req.params;
        if (!roomId) {
            return res.status(400).json({ success: false, message: "roomId is required" });
        }
        const room = await Room.findOne({ roomId });

        if (!room) {
            return res.status(404).json({ success: false, message: "Workspace not found" });
        }

        // Authorization check: only owner can delete the workspace
        if (!room.owner || room.owner.toString() !== req.user?._id?.toString()) {
            return res.status(403).json({ success: false, message: "Not authorized to delete this workspace" });
        }

        await Room.deleteOne({ roomId });
        res.json({ success: true, message: "Workspace deleted successfully" });
    } catch (error) {
        console.error("Failed to delete room:", error);
        res.status(500).json({ success: false, message: "Failed to delete workspace" });
    }
}

export { createRooms, getRooms, deleteRoom };