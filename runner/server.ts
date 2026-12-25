import express, { Request, Response, NextFunction } from "express";
import helmet from "helmet";
import dotenv from "dotenv";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";

dotenv.config();

const execFileAsync = promisify(execFile);

const app = express();
const PORT = Number(process.env.PORT) || 9000;
const INTERNAL_API_KEY = (process.env.INTERNAL_API_KEY || "")
  .trim()
  .replace(/^["']|["']$/g, "");

if (!INTERNAL_API_KEY) {
  console.warn(
    "[Runner Warning]: INTERNAL_API_KEY is not set. All POST /run requests will be rejected until configured."
  );
}

app.use(helmet());
app.use(express.json({ limit: "100kb" }));

const ALLOWED_EXTENSIONS = new Set(["js", "py", "cpp", "html", "css"]);

/**
 * Constant-time API key check so only HyperCode's main backend can invoke /run.
 */
function verifyInternalApiKey(req: Request, res: Response, next: NextFunction) {
  if (!INTERNAL_API_KEY) {
    return res.status(503).json({
      success: false,
      error: "Execution service is not configured.",
    });
  }

  const providedKey = req.header("x-internal-api-key") || "";
  const expectedBuf = Buffer.from(INTERNAL_API_KEY, "utf8");
  const providedBuf = Buffer.from(providedKey, "utf8");

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized runner request.",
    });
  }

  return next();
}

/**
 * Minimal child-process environment (contains zero app secrets).
 */
function getSanitizedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH || "",
  };
  if (process.platform === "win32" && process.env.SystemRoot) {
    env.SystemRoot = process.env.SystemRoot;
  }
  return env;
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "hypercode-runner" });
});

app.post("/run", verifyInternalApiKey, async (req: Request, res: Response) => {
  const { code, filename } = req.body || {};

  if (!code || typeof code !== "string") {
    return res.status(400).json({
      success: false,
      error: "No code provided for execution.",
    });
  }

  if (code.length > 50_000) {
    return res.status(400).json({
      success: false,
      error: "Code payload exceeds maximum size limit (50KB).",
    });
  }

  const safeBasename = path
    .basename(String(filename || "main.js"))
    .replace(/[^a-zA-Z0-9._-]/g, "");
  const ext = safeBasename.split(".").pop()?.toLowerCase() || "js";

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return res.status(400).json({
      success: false,
      error: `Unsupported language extension '.${ext}'. Allowed extensions: js, py, cpp, html, css.`,
    });
  }

  if (ext === "html" || ext === "css") {
    return res.json({
      success: true,
      output: "[System]: Live preview rendered successfully.",
    });
  }

  const runId = crypto.randomUUID();
  const workDir = path.join(os.tmpdir(), `hypercode-run-${runId}`);
  const sourcePath = path.join(workDir, `main.${ext}`);
  const binaryPath =
    ext === "cpp"
      ? path.join(workDir, process.platform === "win32" ? "main.exe" : "main.out")
      : "";

  const cleanup = async () => {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  };

  const runOptions = {
    timeout: 5000,
    maxBuffer: 1024 * 512,
    killSignal: "SIGKILL" as const,
    env: getSanitizedEnv(),
    cwd: workDir,
  };

  try {
    await fs.mkdir(workDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(sourcePath, code, { encoding: "utf8", mode: 0o600 });

    let stdout = "";
    let stderr = "";

    if (ext === "js") {
      const result = await execFileAsync("node", [sourcePath], runOptions);
      stdout = result.stdout;
      stderr = result.stderr;
    } else if (ext === "py") {
      const pyBin = process.platform === "win32" ? "python" : "python3";
      const result = await execFileAsync(pyBin, [sourcePath], runOptions);
      stdout = result.stdout;
      stderr = result.stderr;
    } else if (ext === "cpp") {
      // Separate compile timeout (15s) vs. run timeout (5s)
      await execFileAsync("g++", [sourcePath, "-o", binaryPath], {
        ...runOptions,
        timeout: 15000,
      });
      const result = await execFileAsync(binaryPath, [], runOptions);
      stdout = result.stdout;
      stderr = result.stderr;
    }

    await cleanup();

    if (stderr) {
      return res.json({
        success: false,
        output: stderr.slice(0, 4000),
      });
    }

    return res.json({
      success: true,
      output: (
        stdout || "[Success]: Process executed cleanly with no output streams."
      ).slice(0, 8000),
    });
  } catch (err: any) {
    await cleanup();

    if (err?.killed) {
      return res.json({
        success: false,
        output: "[Execution Error]: Process exceeded maximum safety timeout limit.",
      });
    }

    if (typeof err?.stderr === "string" && err.stderr.trim()) {
      return res.json({
        success: false,
        output: err.stderr.slice(0, 4000),
      });
    }

    console.error("Runner execution failure:", err);
    return res.status(500).json({
      success: false,
      error: "Code execution failed on runner service.",
    });
  }
});

app.listen(PORT, () => {
  console.log(`HyperCode Execution Runner listening on port ${PORT}`);
});
