const isLocalhost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

/**
 * Base URL for REST API calls.
 * - Local dev: hits Express directly on http://localhost:8000
 * - Production (Vercel): uses same-origin "" so /api/* is proxied by vercel.json
 *   to Render, making httpOnly auth cookies 100% first-party (never blocked by browsers).
 */
export const apiBaseUrl = isLocalhost ? "http://localhost:8000" : "";

/**
 * Direct backend URL for WebSockets (Socket.IO) and OAuth browser redirects,
 * which bypass Vercel's serverless HTTP rewrite layer.
 */
export const backendDirectUrl =
  import.meta.env.VITE_BACKEND_URL ||
  (isLocalhost ? "http://localhost:8000" : "https://hypercode-18ib.onrender.com");
