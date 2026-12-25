import { z } from "zod";

const registerSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
});

const loginSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(128, "Password must be at most 128 characters"),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
});

const resetPasswordSechma = z.object({
  token: z.string().min(1),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

const updateEditorSettingsSchema = z.object({
  theme: z.enum(["vs-dark", "light", "hc-black"]).optional(),
  fontSize: z.number().int().min(10).max(32).optional(),
  wordWrap: z.boolean().optional(),
  minimap: z.boolean().optional(),
  terminalPosition: z.enum(["bottom", "right", "left"]).optional(),
  sidebarCollapsed: z.boolean().optional(),
  terminalCollapsed: z.boolean().optional(),
});

const createRoomSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Workspace name cannot be empty")
    .max(80, "Workspace name must be at most 80 characters")
    .optional(),
});

const inviteRoomMemberSchema = z.object({
  email: z.string().trim().email("Invalid collaborator email address"),
});

export {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSechma,
  updateEditorSettingsSchema,
  createRoomSchema,
  inviteRoomMemberSchema,
};