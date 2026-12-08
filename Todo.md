# HyperCode — Project Roadmap

Security score right now: **52 / 100**.
Work through these in order—one phase at a time.

---

## Phase 1: Fix Broken Flows First (Quick Wins)

1. **Let unverified users log into the Dashboard**
   - Right now `loginUser` in `server/src/controllers/auth.controllers.ts` blocks login with a `403` if the email isn't verified.
   - Remove that block so users can land on the Dashboard and use the "Send Verification Email" banner.
   - Keep 2FA locked until the email is verified (check it on both the Dashboard and `toggleTwoFactor` on the backend).

2. **Fix the 2FA toggle not actually doing anything**
   - Turning 2FA on/off currently doesn't behave consistently when logging back in.
   - Check why: verify `isTwoFactorEnabled` is actually saving to MongoDB, returned by `/api/auth/me` and `/api/auth/login`, and synced in `authContext` (also handle Google-only accounts cleanly since they don't have a password).

3. **Fix the frontend not loading properly on other computers (like university PCs)**
   - Check CORS origins (`server/src/app.ts` and `server/server.ts`), `VITE_BACKEND_URL`, cookie `sameSite: "none"` + `secure: true` across domains, and whether Monaco Editor CDN / WebSockets get blocked on strict campus networks.
   - Also fix `Editor.tsx` line 56: `useParams<{ id: string }>()` doesn't match `/editor/:roomId`, so rooms fall back to `"ALPHA-9"` on direct URL visits.

---

## Phase 2: Close the Security Holes

### Must fix right away
- **Lock down Socket.IO** (`server/server.ts`)
  - Anyone can currently connect to Socket.IO and read/edit/delete files in any room just by guessing a `roomId`.
  - Verify the user's JWT cookie on socket connect (`io.use(...)`) and check room ownership/membership before letting them join or edit files.
- **Keep untrusted code away from `.env`** (`server/src/controllers/compiler.controllers.ts`)
  - Right now user JS/Python/C++ runs directly on your main server with only a regex filter—which is easy to bypass to read `.env`.
  - Solved in Phase 3 by moving code execution to its own separate microservice (with zero access to your main `.env`), and later locked down even further with Docker in Phase 5.

### Important hardening
- **Stop storing JWTs in `localStorage`** (`Login.tsx`, `Dashboard.tsx`, `Editor.tsx`, `auth.controllers.ts`)
  - You already set an `httpOnly` cookie—rely only on that cookie (`credentials: "include"`) so XSS can't steal tokens.
- **Add `helmet()` and a JSON body size limit** (`server/src/app.ts`)
  - Protects against common header attacks and oversized payloads (`express.json({ limit: "100kb" })`).
- **Escape `name` in email HTML templates** (`server/src/utils/sendEmail.ts`)
  - Prevents HTML/link injection in verification and 2FA emails.
- **Fix Google OAuth account linking** (`server/src/config/passport.ts`)
  - Don't silently attach `googleId` onto an unverified email/password account without checking ownership.
- **Harden the Live Web Preview** (`client/src/pages/Editor.tsx`)
  - Check `event.source` against the preview iframe ref in `postMessage`, and escape `</script>` / `</style>` in `getHtmlPreviewDoc()`.

### Clean-up & good hygiene
- Pass matching `cookieOptions` into `res.clearCookie("token", ...)` in `logoutUser` so logout actually clears cookies in production.
- Add `authLimiter` to `POST /send-verification` and hash `emailVerificationToken` with SHA-256 before saving to MongoDB.
- Validate `createRooms` and `updateEditorSettings` with Zod, and generate `roomId` on the server with `crypto.randomUUID()` instead of `Math.random()`.
- Stop leaking raw `error.message` in `500` responses and unify login/register/resend error messages to prevent email enumeration.
- Bump minimum password length to 8 (max 128) in `auth.schema.ts`, and remove unused packages (`pg`, `sequelize`, `body-parser`, `socket.io-client`) from `server/package.json`.

---

## Phase 3: Fix Slow Code Execution (Dedicated Microservice)

Running code on the main server causes slowdowns, Render cold starts, and 5-second timeouts on complex code or C++ builds.

- **Create a small separate execution server** (host on Render, Railway, or Fly.io)
  - Single `POST /run` endpoint protected by an internal API key header (`x-internal-api-key`) so only your main backend can call it.
  - Has **no** MongoDB URI, **no** `JWT_SECRET`, and **no** email keys.
  - Uses async `fs.promises` (no `writeFileSync` blocking), `env: {}` when spawning processes, and separate compile vs. run timeouts.
- **Wire the main backend to call the microservice** (`compiler.controllers.ts`)
  - Forward `{ code, filename }` with a clean timeout and show real error messages (`data.error`) in the editor's Execution Console.

---

## Phase 4: Customizable Editor Layout & React Support

Make the editor feel like a real IDE where users can arrange their workspace and run React apps:
- **Movable Terminal / Execution Console** — let users dock the terminal to the **bottom**, **right**, or **left**.
- **Resizable Panels & Collapsible Sidebar** — drag dividers to resize the file tree, editor, live preview, and terminal.
- **Save Layout Preferences** — store `terminalPosition` (`"bottom" | "right" | "left"`) and panel visibility inside the user's `editorSettings` in MongoDB so their layout persists on every computer they log into.
- **Run React (JSX / TSX) in the Editor** — bundle and render React code right inside the browser (using Sandpack or `esbuild-wasm` + a sandboxed preview iframe) so React apps run fast with zero extra load on your backend.

---

## Phase 5: Future Milestones

- **Dockerized Code Execution (After Learning Docker)** — containerize the execution microservice so every code run executes inside an isolated Docker container (`--network=none`, `--read-only`, memory/CPU/process limits).
- **Built-in AI Agents** — add an AI coding assistant directly inside the editor sidebar that can read your open room files, explain errors, suggest fixes, and apply edits with user approval.
