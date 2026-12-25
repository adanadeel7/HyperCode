# HyperCode — Project Roadmap

Security score right now: **92 / 100** *(up from 52 / 100 after Phase 2 hardening, Hybrid PQC Socket.IO encryption, and Phase 3 isolated execution microservice; Phase 5 Docker containerization will take it to 98+)*.
Work through these in order—one phase at a time.

---

## Phase 1: Fix Broken Flows First (Quick Wins)

- [x] 1. **Let unverified users log into the Dashboard**
   - Removed the `403` unverified block from `loginUser` in `server/src/controllers/auth.controllers.ts` so users can land on the Dashboard and use the "Send Verification Email" banner.
   - Enforced the email-verification lock on 2FA on both the Dashboard and `toggleTwoFactor` on the backend.

- [x] 2. **Fix the 2FA toggle not actually doing anything**
   - Synced live user state from `/api/auth/me` in `authContext.tsx` on mount and returned consistent `isEmailVerified`, `isTwoFactorEnabled`, and `hasPassword` fields from `/api/auth/me`, `/api/auth/login`, and `/api/auth/2fa/verify`.
   - Handled Google-only accounts cleanly on both backend (`toggleTwoFactor`) and frontend (`Dashboard.tsx`).

- [ ] 3. **Fix the frontend not loading properly on other computers (like university PCs)**
   - Check CORS origins (`server/src/app.ts` and `server/server.ts`), `VITE_BACKEND_URL`, cookie `sameSite: "none"` + `secure: true` across domains (fixed `RENDER` detection in `cookieOptions`; still consider custom subdomain `api.adancodes.dev` or Vercel `/api` proxy for third-party cookie blocking), and whether Monaco Editor CDN / WebSockets get blocked on strict campus networks.
   - Also fix `Editor.tsx` line 56: `useParams<{ id: string }>()` doesn't match `/editor/:roomId`, so rooms fall back to `"ALPHA-9"` on direct URL visits.

---

## Phase 2: Close the Security Holes

### Must fix right away
- [x] **Lock down Socket.IO** (`server/server.ts`, `client/src/socket.ts`, `client/src/pages/Editor.tsx`)
  - Added `io.use(...)` JWT cookie authentication, room ownership/membership verification in `join-room`, and per-event `isAuthorizedInRoom` guards on `code-change`, `create-file`, `delete-file`, and `select-file`.
- [x] **Keep untrusted code away from `.env`** (`server/src/controllers/compiler.controllers.ts`, `runner/server.ts`)
  - Moved untrusted JS/Python/C++ execution out of the main server into the dedicated `runner/` microservice (zero MongoDB/JWT/SMTP secrets, `x-internal-api-key` auth, sanitized child `env`). Main server fails closed if `RUNNER_URL`/`RUNNER_API_KEY` are unset.

### Important hardening
- [x] **Stop storing JWTs in `localStorage`** (`Login.tsx`, `Dashboard.tsx`, `Editor.tsx`, `authContext.tsx`, `auth.controllers.ts`, `auth.middleware.ts`)
  - Removed `token` from login/2FA JSON responses and `localStorage`; auth now relies strictly on the `httpOnly` cookie (`credentials: "include"`).
- [x] **Add `helmet()` and a JSON body size limit** (`server/src/app.ts`)
  - Installed and mounted `helmet()` and set `express.json({ limit: "100kb" })`.
- [x] **Escape `name` in email HTML templates** (`server/src/utils/sendEmail.ts`)
  - Added `escapeHtml()` to prevent HTML/link injection in verification and 2FA emails.
- [x] **Fix Google OAuth account linking** (`server/src/config/passport.ts`)
  - Verified Google email status and blocked silently attaching `googleId` onto unverified email/password accounts.
- [x] **Harden the Live Web Preview** (`client/src/pages/Editor.tsx`)
  - Verified `event.source === previewIframeRef.current.contentWindow` in `postMessage`, and escaped `</script>` and `</style>` in `getHtmlPreviewDoc()`.

### Clean-up & good hygiene
- [x] Pass matching `cookieOptions` into `res.clearCookie("token", ...)` in `logoutUser` (and unified `isProd` detection across Render/production).
- [x] Add `authLimiter` to `POST /send-verification` and hash `emailVerificationToken` with SHA-256 before saving to MongoDB.
- [x] Validate `createRooms` and `updateEditorSettings` with Zod, and generate `roomId` on the server with `crypto.randomUUID()` instead of `Math.random()`.
- [x] Stop leaking raw `error.message` in `500` responses and unify login/register/resend/2FA error messages to prevent email enumeration.
- [x] Bump minimum password length to 8 (max 128) in `auth.schema.ts`, and remove unused packages (`pg`, `sequelize`, `body-parser`, `socket.io-client`) from `server/package.json`.

---

## Phase 3: Fix Slow Code Execution (Dedicated Microservice)

Running code on the main server causes slowdowns, Render cold starts, and 5-second timeouts on complex code or C++ builds.

- [x] **Create a small separate execution server** (`runner/server.ts`, host on Render, Railway, or Fly.io)
  - Single `POST /run` endpoint protected by constant-time `x-internal-api-key` verification so only your main backend can call it.
  - Has **no** MongoDB URI, **no** `JWT_SECRET`, and **no** email keys.
  - Uses async `fs.promises`, `execFile` (no shell), sanitized child `env`, per-run temp directories, and separate compile (15s) vs. run (5s) timeouts.
- [x] **Wire the main backend to call the microservice** (`server/src/controllers/compiler.controllers.ts`, `client/src/pages/Editor.tsx`)
  - Forwards `{ code, filename }` with a 22s `AbortController` timeout, fails closed if unconfigured, and displays real `data.error` messages in the Execution Console.

---

## Phase 4: Customizable Editor Layout & React Support

Make the editor feel like a real IDE where users can arrange their workspace and run React apps:
- [x] **Movable Terminal / Execution Console** — users can dock the console to the **bottom**, **right**, or **left** (plus clear & hide/show controls).
- [x] **Resizable Panels & Collapsible Sidebar** — powered by `react-resizable-panels` (`Group`/`Panel`/`Separator`) with drag dividers for sidebar, editor, live preview, and console, plus `Ctrl+B` / `Cmd+B` sidebar toggle.
- [x] **Save Layout Preferences** — stored `terminalPosition`, `sidebarCollapsed`, and `terminalCollapsed` inside `user.editorSettings` in MongoDB with Zod validation so layout persists across computers.
- [x] **Run React (JSX / TSX) in the Editor** — built an in-browser `esbuild-wasm` virtual-FS bundler (`client/src/utils/reactBundler.ts`) that compiles `.jsx`/`.tsx` + local imports and renders them live inside the hardened sandboxed iframe with an ErrorBoundary and zero backend load.

---

## Phase 5: Future Milestones

- **Dockerized Code Execution (After Learning Docker)** — containerize the execution microservice so every code run executes inside an isolated Docker container (`--network=none`, `--read-only`, memory/CPU/process limits).
- **Built-in AI Agents** — add an AI coding assistant directly inside the editor sidebar that can read your open room files, explain errors, suggest fixes, and apply edits with user approval.

Add Chat Features 

Add an Ai voice model/text that can tell someone new coming to the workspace what the project is doing or code is about

