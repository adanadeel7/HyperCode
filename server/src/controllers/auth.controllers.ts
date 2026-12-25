import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { UserDocument, User } from "../models/Users.models.js";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { Request, Response } from "express";
import crypto from "crypto";
import {
  sendVerificationEmail,
  sendTwoFactorOTPEmail,
} from "../utils/sendEmail.js";
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSechma,
  updateEditorSettingsSchema,
} from "../schema/auth.schema.js";
import { hashedPassword } from "../utils/hast.js";

dotenv.config();

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// Short-lived, single-use OAuth exchange codes (60s TTL) so the frontend can
// exchange the code over its same-origin /api proxy and receive a first-party httpOnly cookie.
const oauthExchangeCodes = new Map<string, { userId: string; expiresAt: number }>();

function cleanupExpiredOAuthCodes() {
  const now = Date.now();
  for (const [key, value] of oauthExchangeCodes.entries()) {
    if (value.expiresAt <= now) {
      oauthExchangeCodes.delete(key);
    }
  }
}

const isProd =
  process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);

const cookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: (isProd ? "none" : "lax") as "none" | "strict" | "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

function getJWTSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not defined in environment");
  }
  return secret;
}

const jwt_secret = getJWTSecret();

if (!jwt_secret) {
  throw new Error("JWT_SECRET is not defined in environment");
}

async function registerUser(req: Request, res: Response) {
  try {
    const parseResult = registerSchema.safeParse(req.body);
    if (!parseResult.success) {
      const errorMessage = parseResult.error.issues[0]?.message || "Invalid registration input";
      return res.status(400).json({
        message: errorMessage,
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const { name, email, password } = parseResult.data;
    const normalizedEmail = email.toLowerCase().trim();
    const isUserAlreadyExist = await User.findOne({
      email: normalizedEmail,
    });

    if (isUserAlreadyExist) {
      return res.status(400).json({
        message: "Unable to complete registration. Please check your details or try logging in.",
      });
    }

    const passwordHash = await hashedPassword(password);

    const verificationToken = crypto.randomBytes(32).toString("hex");
    const hashedVerificationToken = hashToken(verificationToken);
    const emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: passwordHash,
      isEmailVerified: false,
      emailVerificationToken: hashedVerificationToken,
      emailVerificationExpires: emailVerificationExpires,
    });

    const isProduction =
      process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);
    const frontendUrl = (
      process.env.FRONTEND_URL ||
      (isProduction ? "https://hyper-code.vercel.app" : "http://localhost:5173")
    ).replace(/\/$/, "");

    try {
      await sendVerificationEmail(
        user.email,
        user.name,
        verificationToken,
        frontendUrl,
      );
    } catch (emailError) {
      await User.deleteOne({ _id: user._id });
      console.error("Email sending failure during registration:", emailError);
      return res.status(500).json({
        message: "Failed to send verification email. Please try again later.",
      });
    }

    return res.status(201).json({
      success: true,
      requiresVerification: true,
      message:
        "Registration successful! A verification link has been sent to your email. You can log in now and verify from your Dashboard.",
      email: user.email,
    });
  } catch (error) {
    console.error("Registration failed:", error);
    return res.status(500).json({ message: "Registration failed. Please try again later." });
  }
}

async function verifyEmail(req: Request, res: Response) {
  try {
    const token = req.query.token as string | undefined;

    if (!token || typeof token !== "string") {
      return res
        .status(400)
        .json({ message: "Invalid or missing verification token" });
    }

    const hashedToken = hashToken(token);
    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: new Date() },
    });

    if (!user) {
      return res
        .status(400)
        .json({ message: "Verification link is invalid or has expired." });
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpires = undefined;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully! You can now log in.",
    });
  } catch (err) {
    console.error("Email verification failed:", err);
    return res.status(500).json({ message: "Email verification failed" });
  }
}

async function resendVerificationEmail(req: Request, res: Response) {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        message: "Email is required",
      });
    }

    const genericSuccessMessage =
      "If an unverified account exists for this email, a verification link has been sent.";

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    if (!user || user.isEmailVerified) {
      return res.status(200).json({
        success: true,
        message: genericSuccessMessage,
      });
    }

    const verificationToken = crypto.randomBytes(32).toString("hex");
    user.emailVerificationToken = hashToken(verificationToken);
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    const isProduction =
      process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);
    const frontendUrl = (
      process.env.FRONTEND_URL ||
      (isProduction ? "https://hyper-code.vercel.app" : "http://localhost:5173")
    ).replace(/\/$/, "");
    await sendVerificationEmail(
      user.email,
      user.name,
      verificationToken,
      frontendUrl,
    );

    return res.status(200).json({
      success: true,
      message: genericSuccessMessage,
    });
  } catch (error) {
    console.error("Failed to resend verification email:", error);
    return res.status(500).json({ message: "Failed to resend verification email" });
  }
}

async function sendMyVerificationEmail(req: Request, res: Response) {
  try {
    const userId = req.user?._id;

    if (!userId) {
      return res.status(401).json({ message: "Not authorized" });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.isEmailVerified) {
      return res
        .status(400)
        .json({ message: "Your email is already verified." });
    }

    const verificationToken = crypto.randomBytes(32).toString("hex");
    user.emailVerificationToken = hashToken(verificationToken);
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    const isProduction =
      process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);
    const frontendUrl = (
      process.env.FRONTEND_URL ||
      (isProduction ? "https://hyper-code.vercel.app" : "http://localhost:5173")
    ).replace(/\/$/, "");

    await sendVerificationEmail(
      user.email,
      user.name,
      verificationToken,
      frontendUrl,
    );
    return res.status(200).json({
      success: true,
      message: "Verification email sent to your inbox!",
    });
  } catch (error) {
    console.error("Failed to send verification email:", error);
    return res.status(500).json({ message: "Failed to send verification email" });
  }
}

async function loginUser(req: Request, res: Response) {
  try {
    const parseResult = loginSchema.safeParse(req.body);
    if (!parseResult.success) {
      const errorMessage = parseResult.error.issues[0]?.message || "Invalid login input";
      return res.status(400).json({
        message: errorMessage,
        errors: parseResult.error.flatten().fieldErrors,
      });
    }

    const { email, password } = parseResult.data;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({
      email: normalizedEmail,
    });

    if (!user || !user.password) {
      return res.status(400).json({
        message: "Invalid email or password",
      });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return res.status(400).json({
        message: "Invalid email or password",
      });
    }

    if (user.isTwoFactorEnabled && user.isEmailVerified) {
      const otp = crypto.randomInt(100000, 1000000).toString();
      const salt = await bcrypt.genSalt(10);
      user.twoFactorOtp = await bcrypt.hash(otp, salt);
      user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
      user.twoFactorAttempts = 0;
      await user.save();

      try {
        await sendTwoFactorOTPEmail(user.email, user.name, otp);
      } catch (emailError) {
        console.error("2FA OTP email failed to send:", emailError);
        return res.status(500).json({
          message: "Failed to send security code email. Please try again.",
        });
      }

      return res.status(200).json({
        twoFactorRequired: true,
        email: user.email,
        message: "A 6-digit security code has been sent to your email.",
      });
    }

    const token = jwt.sign(
      {
        id: user._id,
      },
      jwt_secret,
      { expiresIn: "7d" },
    );

    res.cookie("token", token, cookieOptions);

    res.status(200).json({
      message: "User Login Successfully",
      user: {
        _id: user._id,
        email: user.email,
        name: user.name,
        isEmailVerified: Boolean(user.isEmailVerified),
        isTwoFactorEnabled: Boolean(user.isTwoFactorEnabled),
        hasPassword: Boolean(user.password),
        editorSettings: user.editorSettings,
      },
    });
  } catch (error) {
    console.error("Login failed:", error);
    return res.status(500).json({ message: "Login failed. Please try again later." });
  }
}

async function logoutUser(req: Request, res: Response) {
  res.clearCookie("token", {
    httpOnly: cookieOptions.httpOnly,
    secure: cookieOptions.secure,
    sameSite: cookieOptions.sameSite,
  });
  res.status(200).json({
    message: "User Successfully Logged out",
  });
}

async function verifyTwoFactorOTP(req: Request, res: Response) {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        message: "Email and OTP code are required",
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return res
        .status(400)
        .json({ message: "Invalid or expired security code. Please log in again." });
    }

    if (
      !user.twoFactorOtp ||
      !user.twoFactorOtpExpires ||
      user.twoFactorOtpExpires < new Date()
    ) {
      return res
        .status(400)
        .json({ message: "Security code has expired. Please log in again." });
    }

    if ((user.twoFactorAttempts || 0) >= 5) {
      user.twoFactorOtp = undefined;
      user.twoFactorOtpExpires = undefined;
      user.twoFactorAttempts = 0;
      await user.save();
      return res.status(429).json({
        message: "Too many failed attempts. Security code invalidated. Please log in again.",
      });
    }

    const isOtpValid = await bcrypt.compare(String(otp).trim(), user.twoFactorOtp);
    if (!isOtpValid) {
      user.twoFactorAttempts = (user.twoFactorAttempts || 0) + 1;
      await user.save();
      const remainingAttempts = Math.max(0, 5 - user.twoFactorAttempts);
      return res.status(400).json({
        message: remainingAttempts > 0
          ? `Invalid security code. ${remainingAttempts} attempts remaining.`
          : "Invalid security code. Maximum attempts exceeded. Please log in again.",
      });
    }

    user.twoFactorOtp = undefined;
    user.twoFactorOtpExpires = undefined;
    user.twoFactorAttempts = 0;
    await user.save();

    const token = jwt.sign({ id: user._id }, jwt_secret, { expiresIn: "7d" });

    res.cookie("token", token, cookieOptions);

    return res.status(200).json({
      success: true,
      message: "2FA Verification successful",
      user: {
        _id: user._id,
        email: user.email,
        name: user.name,
        isEmailVerified: Boolean(user.isEmailVerified),
        isTwoFactorEnabled: Boolean(user.isTwoFactorEnabled),
        hasPassword: Boolean(user.password),
        editorSettings: user.editorSettings,
      },
    });
  } catch (error) {
    console.error("2FA verification failed:", error);
    return res.status(500).json({ message: "2FA verification failed" });
  }
}

async function toggleTwoFactor(req: Request, res: Response) {
  try {
    const userId = req.user?._id;
    const { password } = req.body;

    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!user.isEmailVerified) {
      return res.status(403).json({
        message: "Please verify your email address before managing 2FA.",
      });
    }

    const userPassword = user.password;
    if (!userPassword) {
      return res.status(400).json({
        message: "2FA is managed by Google for Google-only accounts.",
      });
    }

    if (!password) {
      return res.status(400).json({
        message: "Password confirmation required",
      });
    }

    const isMatch = await bcrypt.compare(password, userPassword);
    if (!isMatch) {
      return res.status(401).json({ message: "Incorrect password" });
    }

    user.isTwoFactorEnabled = !Boolean(user.isTwoFactorEnabled);
    await user.save();

    return res.status(200).json({
      success: true,
      isTwoFactorEnabled: user.isTwoFactorEnabled,
      message: user.isTwoFactorEnabled
        ? "Two-factor authentication enabled successfully"
        : "Two-factor authentication disabled",
    });
  } catch (error) {
    console.error("Failed to toggle 2FA:", error);
    return res.status(500).json({ message: "Failed to toggle 2FA" });
  }
}

async function getCurrentUser(req: Request, res: Response) {
  try {
    const user = req.user;

    if (!user) {
      return res.status(401).json({ message: "User not found" });
    }

    const hasPassword = Boolean(
      await User.exists({
        _id: user._id,
        password: { $exists: true, $nin: [null, ""] },
      })
    );

    return res.status(200).json({
      success: true,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        isEmailVerified: Boolean(user.isEmailVerified),
        isTwoFactorEnabled: Boolean(user.isTwoFactorEnabled),
        hasPassword,
        editorSettings: user.editorSettings,
      },
    });
  } catch (error) {
    console.error("Failed to fetch user:", error);
    return res.status(500).json({ message: "Failed to fetch user" });
  }
}


function googleAuthCallback(req: Request, res: Response) {
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);
  const ALLOWED_ORIGINS = [
    "https://hypercodes.adancodes.dev",
    "https://hyper-code.vercel.app",
    "http://localhost:5173",
    process.env.FRONTEND_URL
  ].filter(Boolean).map((url) => (url as string).replace(/\/$/, ""));

  let frontendUrl = (
    process.env.FRONTEND_URL ||
    (isProd ? "https://hypercodes.adancodes.dev" : "http://localhost:5173")
  ).replace(/\/$/, "");

  if (req.query.state) {
    try {
      const parsed = JSON.parse(
        Buffer.from(String(req.query.state), "base64").toString("utf8"),
      );
      if (parsed.origin) {
        const normalizedOrigin = String(parsed.origin).replace(/\/$/, "");
        if (ALLOWED_ORIGINS.includes(normalizedOrigin)) {
          frontendUrl = normalizedOrigin;
        }
      }
    } catch (e) {
      console.warn("Failed to parse OAuth state parameter:", e);
    }
  }

  try {
    if (!req.user) {
      return res.redirect(`${frontendUrl}/login?error=auth_failed`);
    }
    const user = req.user as UserDocument;

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.error("JWT_SECRET environment variable is missing!");
      return res.redirect(
        `${frontendUrl}/login?error=server_configuration_error`,
      );
    }

    const token = jwt.sign({ id: user._id }, jwtSecret, { expiresIn: "7d" });

    res.cookie("token", token, cookieOptions);

    // Issue a single-use 60-second exchange code so cross-domain deployments (Vercel -> Render)
    // can set a first-party httpOnly cookie through the same-origin /api proxy.
    cleanupExpiredOAuthCodes();
    const exchangeCode = crypto.randomBytes(32).toString("hex");
    oauthExchangeCodes.set(hashToken(exchangeCode), {
      userId: user._id.toString(),
      expiresAt: Date.now() + 60 * 1000,
    });

    return res.redirect(`${frontendUrl}/?login=google&code=${encodeURIComponent(exchangeCode)}`);
  } catch (error) {
    console.error("googleAuthCallback exception:", error);
    return res.redirect(`${frontendUrl}/login?error=oauth_callback_exception`);
  }
}

async function exchangeGoogleCode(req: Request, res: Response) {
  try {
    const { code } = req.body;
    if (!code || typeof code !== "string") {
      return res.status(400).json({ message: "Missing OAuth exchange code" });
    }

    cleanupExpiredOAuthCodes();
    const hashedCode = hashToken(code);
    const entry = oauthExchangeCodes.get(hashedCode);
    // Single-use: delete immediately regardless of validity
    oauthExchangeCodes.delete(hashedCode);

    if (!entry || entry.expiresAt <= Date.now()) {
      return res.status(401).json({ message: "OAuth code is invalid or expired" });
    }

    const user = await User.findById(entry.userId);
    if (!user) {
      return res.status(401).json({ message: "User not found" });
    }

    const token = jwt.sign({ id: user._id }, jwt_secret, { expiresIn: "7d" });
    res.cookie("token", token, cookieOptions);

    return res.status(200).json({
      success: true,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        isEmailVerified: Boolean(user.isEmailVerified),
        isTwoFactorEnabled: Boolean(user.isTwoFactorEnabled),
        hasPassword: Boolean(user.password),
        editorSettings: user.editorSettings,
      },
    });
  } catch (error) {
    console.error("Google OAuth code exchange failed:", error);
    return res.status(500).json({ message: "Failed to complete Google sign-in" });
  }
}

async function getSocketToken(req: Request, res: Response) {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const socketToken = jwt.sign(
      { id: req.user._id, purpose: "socket" },
      jwt_secret,
      { expiresIn: "60s" }
    );

    return res.status(200).json({ success: true, token: socketToken });
  } catch (error) {
    console.error("Failed to mint socket token:", error);
    return res.status(500).json({ message: "Failed to initialize realtime session" });
  }
}

async function updateEditorSettings(req: Request, res: Response) {
  try {
    const userId = req.user?._id;

    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const parseResult = updateEditorSettingsSchema.safeParse(req.body);
    if (!parseResult.success) {
      const errorMessage =
        parseResult.error.issues[0]?.message || "Invalid editor settings";
      return res.status(400).json({ message: errorMessage });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const {
      theme,
      fontSize,
      wordWrap,
      minimap,
      terminalPosition,
      sidebarCollapsed,
      terminalCollapsed,
    } = parseResult.data;

    if (theme !== undefined) user.editorSettings.theme = theme;
    if (fontSize !== undefined) user.editorSettings.fontSize = fontSize;
    if (wordWrap !== undefined) user.editorSettings.wordWrap = wordWrap;
    if (minimap !== undefined) user.editorSettings.minimap = minimap;
    if (terminalPosition !== undefined) user.editorSettings.terminalPosition = terminalPosition;
    if (sidebarCollapsed !== undefined) user.editorSettings.sidebarCollapsed = sidebarCollapsed;
    if (terminalCollapsed !== undefined) user.editorSettings.terminalCollapsed = terminalCollapsed;

    await user.save();

    return res.status(200).json({
      success: true,
      editorSettings: user.editorSettings,
    });
  } catch (error) {
    console.error("Failed to update editor settings:", error);
    return res.status(500).json({ message: "Failed to update editor settings" });
  }
}

export {
  registerUser,
  loginUser,
  logoutUser,
  googleAuthCallback,
  exchangeGoogleCode,
  getSocketToken,
  verifyEmail,
  resendVerificationEmail,
  verifyTwoFactorOTP,
  toggleTwoFactor,
  sendMyVerificationEmail,
  getCurrentUser,
  updateEditorSettings
};
