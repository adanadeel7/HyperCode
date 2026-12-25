import { Request, Response } from "express";
import path from "path";

const ALLOWED_EXTENSIONS = new Set(["js", "py", "cpp", "html", "css"]);

async function codeExecution(req: Request, res: Response) {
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

  const runnerUrl = (process.env.RUNNER_URL || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\/$/, "");
  const runnerApiKey = (process.env.RUNNER_API_KEY || "")
    .trim()
    .replace(/^["']|["']$/g, "");

  // Fail closed: never execute untrusted code on the main server that holds .env secrets
  if (!runnerUrl || !runnerApiKey) {
    console.error(
      "Code execution blocked: RUNNER_URL or RUNNER_API_KEY is not configured."
    );
    return res.status(503).json({
      success: false,
      error:
        "Code execution service is not configured yet. Set RUNNER_URL and RUNNER_API_KEY on the backend.",
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 22_000);

  try {
    const runnerResponse = await fetch(`${runnerUrl}/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-api-key": runnerApiKey,
      },
      body: JSON.stringify({ code, filename: safeBasename }),
      signal: controller.signal,
    });

    const rawText = await runnerResponse.text();
    let data: { success?: boolean; output?: string; error?: string } = {};
    try {
      data = JSON.parse(rawText);
    } catch {
      console.error(
        `Runner returned non-JSON (HTTP ${runnerResponse.status}) from ${runnerUrl}/run:`,
        rawText.slice(0, 300)
      );
    }

    if (!runnerResponse.ok) {
      console.error(
        `Runner rejected request (HTTP ${runnerResponse.status}):`,
        data.error || rawText.slice(0, 200)
      );
      if (runnerResponse.status === 401 || runnerResponse.status === 403) {
        return res.status(502).json({
          success: false,
          error:
            data.error ||
            "Runner authentication failed. Check that RUNNER_API_KEY matches INTERNAL_API_KEY and RUNNER_URL points to your runner service.",
        });
      }
      return res.status(runnerResponse.status).json({
        success: false,
        error: data.error || "Execution runner returned an error.",
      });
    }

    return res.status(200).json({
      success: Boolean(data.success),
      output: data.output,
      error: data.error,
    });
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return res.status(504).json({
        success: false,
        error: "Execution service timed out. Please try again.",
      });
    }

    console.error("Failed to reach execution runner:", err);
    return res.status(502).json({
      success: false,
      error: "Could not reach the code execution service.",
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export default codeExecution;
