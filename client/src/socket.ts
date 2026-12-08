import { io } from "socket.io-client";
import { apiBaseUrl, backendDirectUrl } from "./config/api";

export const initSocket = async () => {
    let token: string | undefined;
    try {
        const res = await fetch(`${apiBaseUrl}/api/auth/socket-token`, {
            credentials: "include",
        });
        if (res.ok) {
            const data = await res.json();
            if (typeof data?.token === "string") {
                token = data.token;
            }
        }
    } catch (err) {
        console.error("Failed to fetch socket handshake token:", err);
    }

    return io(backendDirectUrl, {
        forceNew: true,
        reconnectionAttempts: Infinity,
        timeout: 10000,
        transports: ["websocket", "polling"],
        withCredentials: true,
        auth: token ? { token } : undefined,
    });
};
