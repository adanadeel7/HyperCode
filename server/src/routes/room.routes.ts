import { Router } from "express";
import { protect } from "../middleware/auth.middleware.js";
import { roomLimiter } from "../middleware/rateLimiter.middleware.js";
import { addRoomMember, createRooms, deleteRoom, getRooms } from "../controllers/rooms.controllers.js";

const router = Router();

router.get("/rooms", protect, getRooms);

router.post("/rooms", protect, roomLimiter, createRooms);

// POST /api/rooms/:roomId/members: Owner-only collaborator invite
router.post("/rooms/:roomId/members", protect, roomLimiter, addRoomMember);

// DELETE /api/rooms/:roomId: Delete a workspace (requires ownership)
router.delete("/rooms/:roomId", protect, roomLimiter, deleteRoom);

export default router;
