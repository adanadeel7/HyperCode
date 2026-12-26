import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Copy,
  Moon,
  FolderGit2,
  Play,
  Terminal as TermIcon,
  FileCode,
  Users,
  Plus,
  Trash2,
  Globe,
  FileText,
  Code,
  Settings,
  ShieldCheck,
  PanelLeft,
  PanelRight,
  PanelBottom,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  X,
  UserPlus,
} from "lucide-react";
import { gsap } from "gsap";
import { useLocation, useParams, useNavigate } from "react-router-dom";
import MonacoEditor from "@monaco-editor/react";
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from "react-resizable-panels";
import { initSocket } from "../socket.js";
import toast from "react-hot-toast";
import { useAuth } from "../context/authContext.js";
import EditorSettingsModal, { type EditorSettings } from "../components/EditorSettingsModal";
import {
  encapsulatePqcKey,
  encryptJsonWithAesGcm,
  decryptJsonWithAesGcm,
  type EncryptedPacket,
} from "../utils/pqc";
import { bundleReactWorkspace } from "../utils/reactBundler";
import { apiBaseUrl } from "../config/api";

const backendUrl = apiBaseUrl;


interface LocationState {
  room?: string;
  userName?: string;
}

interface Client {
  socketId: string;
  userName: string;
}

interface WorkspaceFile {
  name: string;
  content: string;
}

interface FileDeletedPayload {
  filename: string;
  nextActive: string;
}

interface ExecuteResponse {
  success?: boolean;
  output?: string;
  error?: string;
  message?: string;
}

interface SocketInstance {
  on: (event: string, callback: (...args: any[]) => void) => void;
  emit: (event: string, data?: any) => void;
  disconnect: () => void;
}

function Editor() {
  const navigate = useNavigate();
  
  const containerRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainWorkspaceRef = useRef<HTMLElement>(null);
  const socketRef = useRef<SocketInstance | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement>(null);
  const pqcKeyRef = useRef<CryptoKey | null>(null);
  const [pqcActive, setPqcActive] = useState<boolean>(false);

  const { roomId: paramRoomId } = useParams<{ roomId: string }>();
  const location = useLocation();
  const passedState = (location.state as LocationState) || {};

  const [roomId] = useState<string>(paramRoomId || passedState.room || "ALPHA-9");
  const [currentUserName] = useState<string>(passedState.userName || "Adan Adeel");
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [clients, setClients] = useState<Client[]>([]);

  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [activeFile, setActiveFile] = useState<string>("main.js");
  const [code, setCode] = useState<string>(`// Loading workspace from cloud layer...`);
  
  const [newFileName, setNewFileName] = useState<string>("");
  const [showNewFileInput, setShowNewFileInput] = useState<boolean>(false);
  const [showInviteInput, setShowInviteInput] = useState<boolean>(false);
  const [inviteEmail, setInviteEmail] = useState<string>("");
  const [isInviting, setIsInviting] = useState<boolean>(false);

  const [terminalLogs, setTerminalLogs] = useState<string[]>([
    `[System]: Terminal session initialized for developer: ${passedState.userName || "Adan Adeel"}`
  ]);


  const { user, setUser } = useAuth();
  const [editorTheme, setEditorTheme] = useState(user?.editorSettings?.theme || "vs-dark");
  const [fontSizes, setfontSize] = useState(user?.editorSettings?.fontSize || 13);
  const [wordWraps, setwordWrap] = useState(user?.editorSettings?.wordWrap ?? true);
  const [minimaps, setMinimap] = useState(user?.editorSettings?.minimap ?? false);
  const [terminalPosition, setTerminalPosition] = useState<"bottom" | "right" | "left">(
    user?.editorSettings?.terminalPosition || "bottom"
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    user?.editorSettings?.sidebarCollapsed ?? false
  );
  const [terminalCollapsed, setTerminalCollapsed] = useState<boolean>(
    user?.editorSettings?.terminalCollapsed ?? false
  );
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [reactPreviewHtml, setReactPreviewHtml] = useState<string>("");
  const [isBundlingReact, setIsBundlingReact] = useState<boolean>(false);
  const [previewNonce, setPreviewNonce] = useState<number>(0);

  const persistEditorSettings = async (settings: Partial<EditorSettings>): Promise<boolean> => {
    setIsSavingSettings(true);
    try {
      const res = await fetch(`${backendUrl}/api/auth/settings`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setEditorTheme(data.editorSettings.theme);
        setfontSize(data.editorSettings.fontSize);
        setwordWrap(data.editorSettings.wordWrap);
        setMinimap(data.editorSettings.minimap);
        if (data.editorSettings.terminalPosition) {
          setTerminalPosition(data.editorSettings.terminalPosition);
        }
        if (typeof data.editorSettings.sidebarCollapsed === "boolean") {
          setSidebarCollapsed(data.editorSettings.sidebarCollapsed);
        }
        if (typeof data.editorSettings.terminalCollapsed === "boolean") {
          setTerminalCollapsed(data.editorSettings.terminalCollapsed);
        }
        setUser((prev) => (prev ? { ...prev, editorSettings: data.editorSettings } : prev));
        return true;
      }
      toast.error(data.message || "Failed to save editor settings");
      return false;
    } catch (err) {
      console.error(err);
      toast.error("Error connecting to server");
      return false;
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleToggleTheme = () => {
    const nextTheme = editorTheme === "vs-dark" ? "light" : "vs-dark";
    persistEditorSettings({ theme: nextTheme });
  };

  const handleChangeTerminalPosition = (pos: "bottom" | "right" | "left") => {
    setTerminalPosition(pos);
    setTerminalCollapsed(false);
    persistEditorSettings({ terminalPosition: pos, terminalCollapsed: false });
  };

  const handleToggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    persistEditorSettings({ sidebarCollapsed: next });
  };

  const handleToggleTerminal = () => {
    const next = !terminalCollapsed;
    setTerminalCollapsed(next);
    persistEditorSettings({ terminalCollapsed: next });
  };

  const handleSaveSettings = async (settings: EditorSettings) => {
    const success = await persistEditorSettings(settings);
    if (success) setShowSettingsModal(false);
  };

  // Keyboard shortcut: Ctrl+B / Cmd+B toggles sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((prev) => {
          const next = !prev;
          persistEditorSettings({ sidebarCollapsed: next });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);


  const getLanguageFromFilename = (filename: string): string => {
    const ext = filename.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'js':
      case 'jsx':
        return 'javascript';
      case 'ts':
      case 'tsx':
        return 'typescript';
      case 'py': return 'python';
      case 'cpp': return 'cpp';
      case 'html': return 'html';
      case 'css': return 'css';
      default: return 'plaintext';
    }
  };

  const getFileIcon = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'html': return <Globe className="w-3.5 h-3.5 text-orange-400" />;
      case 'css': return <FileText className="w-3.5 h-3.5 text-pink-400" />;
      case 'js': return <FileCode className="w-3.5 h-3.5 text-yellow-400" />;
      case 'jsx':
      case 'tsx':
        return <Code className="w-3.5 h-3.5 text-cyan-400" />;
      case 'ts': return <FileCode className="w-3.5 h-3.5 text-blue-400" />;
      case 'py': return <Code className="w-3.5 h-3.5 text-blue-400" />;
      case 'cpp': return <Code className="w-3.5 h-3.5 text-teal-400" />;
      default: return <FileText className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  const activeFileRef = useRef<string>(activeFile);
  const filesRef = useRef<WorkspaceFile[]>(files);

  useEffect(() => {
    activeFileRef.current = activeFile;
  }, [activeFile]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  // 1. Core Synchronization WebSocket Event Effects Pipeline
  useEffect(() => { 
    let isMounted = true;

    const initConnection = async () => { 
      if (socketRef.current) {
        socketRef.current.disconnect();
      }

      const socketInstance = await initSocket();
      
      if (!isMounted) {
        socketInstance.disconnect();
        return;
      }

      socketRef.current = socketInstance;

      socketRef.current.on("connect_error", (err: Error) => handleErrors(err));
      socketRef.current.on("connect_failed", (err: Error) => handleErrors(err));

      function handleErrors(e: Error) {
        console.error("Socket link connection exception encountered", e);
        if (isMounted) {
          setTerminalLogs((p) => [...p, "[Error]: Dynamic system synchronization fallback failing."]);
        }
      }

      socketRef.current.on("pqc-server-pubkey", async ({ publicKey }: { publicKey: string }) => {
        if (!isMounted || !publicKey || !socketRef.current) return;
        try {
          const { cipherTextBase64, aesKey } = await encapsulatePqcKey(publicKey);
          if (!isMounted) return;
          pqcKeyRef.current = aesKey;
          socketRef.current.emit("pqc-client-encapsulate", { cipherText: cipherTextBase64 });
        } catch (err) {
          console.error("PQC key encapsulation failed:", err);
        }
      });

      socketRef.current.on("pqc-ready", ({ algorithm }: { algorithm: string }) => {
        if (!isMounted) return;
        setPqcActive(true);
        setTerminalLogs((p) => [...p, `[PQC]: Quantum-safe channel active (${algorithm})`]);
      });

      socketRef.current.on("room-error", ({ message }: { message: string }) => {
        if (!isMounted) return;
        toast.error(message || "Unable to access this workspace.");
        navigate("/room", { replace: true });
      });

      socketRef.current.emit("join-room", { 
        roomId, 
        currentUserName
      });

      // LISTEN 1: Catch acknowledgement response when joining room successfully
      socketRef.current.on("room-joined-success", ({ clients, files: roomFiles, activeFile: roomActiveFile }: { clients: Client[], files: WorkspaceFile[], activeFile: string }) => {
        if (!isMounted) return;
        setClients(clients);
        if (roomFiles && roomFiles.length > 0) {
          setFiles(roomFiles);
          const currentFile = roomFiles.find(f => f.name === roomActiveFile) || roomFiles[0];
          if (currentFile) {
            setActiveFile(currentFile.name);
            setCode(currentFile.content);
          }
        }
        setTerminalLogs((p) => [...p, `[System]: Successfully mapped connection token to space: #${roomId}`]);
      });

      // LISTEN 2: Fired when any peer enters the channel matrix context
      socketRef.current.on("user-joined", ({ userName, clients }: { userName: string, clients: Client[] }) => {
        if (isMounted) {
          setClients(clients);
          setTerminalLogs((p) => [...p, `[System]: Peer connection established: ${userName || "A developer"} entered workspace.`]);
        }
      });

      // LISTEN 3: Real-time Incoming Document Keystroke Stream Sync Updates (PQC AES-256-GCM decrypted)
      socketRef.current.on("code-update", async (payload: { filename?: string; code?: string; encrypted?: EncryptedPacket }) => {
        if (!isMounted) return;

        let filename = payload.filename;
        let incomingCode = payload.code;

        if (payload.encrypted && pqcKeyRef.current) {
          try {
            const decrypted = await decryptJsonWithAesGcm<{ filename: string; code: string }>(
              pqcKeyRef.current,
              payload.encrypted
            );
            filename = decrypted.filename;
            incomingCode = decrypted.code;
          } catch (err) {
            console.error("Failed to decrypt incoming PQC code-update:", err);
            return;
          }
        }

        if (!filename || typeof incomingCode !== "string") return;

        setFiles(prev => prev.map(f => f.name === filename ? { ...f, content: incomingCode } : f));
        
        if (filename === activeFileRef.current) {
          setCode(incomingCode);
        }
      });

      // LISTEN 4: Fired when new file is created in workspace
      socketRef.current.on("file-created", (newFile: WorkspaceFile) => {
        if (!isMounted) return;
        setFiles(prev => {
          if (prev.some(f => f.name === newFile.name)) return prev;
          return [...prev, newFile];
        });
        setTerminalLogs((p) => [...p, `[System]: File created: ${newFile.name}`]);
      });

      // LISTEN 5: Fired when a file is deleted from workspace
      socketRef.current.on("file-deleted", ({ filename, nextActive }: FileDeletedPayload) => {
        if (!isMounted) return;
        setFiles(prev => prev.filter(f => f.name !== filename));
        if (activeFileRef.current === filename) {
          setActiveFile(nextActive);
          const fileObj = filesRef.current.find(file => file.name === nextActive);
          setCode(fileObj ? fileObj.content : "");
        }
        setTerminalLogs((p) => [...p, `[System]: File deleted: ${filename}`]);
      });

      // LISTEN 6: Fired when another user shifts focus to a different file
      socketRef.current.on("file-selected", (filename: string) => {
        if (!isMounted) return;
        setActiveFile(filename);
        const fileObj = filesRef.current.find(file => file.name === filename);
        setCode(fileObj ? fileObj.content : "");
      });

      // LISTEN 7: Fired when an alternative peer leaves or closes their workspace browser tab
      socketRef.current.on("user-left", ({ userName, socketId, clients: updatedClients }: { userName: string, socketId: string, clients: Client[] }) => {
        if (!isMounted) return;
        setTerminalLogs((p) => [...p, `[System]: Peer connection terminated: ${userName || "A developer"} left workspace.`]);
        
        if (updatedClients) {
          setClients(updatedClients);
        } else {
          setClients((prev) => prev.filter((client) => client.socketId !== socketId));
        }
      });
    };

    initConnection();

    return () => {
      isMounted = false;
      pqcKeyRef.current = null;
      setPqcActive(false);
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [roomId, currentUserName]);

  const handleCodeChange = async (value: string | undefined) => {
    const safeValue = value || "";
    setCode(safeValue);
    setFiles(prev => prev.map(f => f.name === activeFile ? { ...f, content: safeValue } : f));

    if (socketRef.current) {
      if (pqcKeyRef.current) {
        try {
          const encrypted = await encryptJsonWithAesGcm(pqcKeyRef.current, {
            filename: activeFile,
            code: safeValue,
          });
          socketRef.current.emit("code-change", { roomId, encrypted });
          return;
        } catch (err) {
          console.error("Failed to encrypt PQC code-change:", err);
        }
      }

      socketRef.current.emit("code-change", {
        roomId,
        filename: activeFile,
        code: safeValue
      });
    }
  };

  const handleSelectFile = (filename: string) => {
    setActiveFile(filename);
    const fileObj = files.find(file => file.name === filename);
    setCode(fileObj ? fileObj.content : "");
    if (socketRef.current) {
      socketRef.current.emit("select-file", { roomId, filename });
    }
  };

  const handleCreateFile = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newFileName.trim()) return;

    if (files.some(f => f.name.toLowerCase() === newFileName.toLowerCase())) {
      toast.error("File already exists!");
      return;
    }

    const ext = newFileName.split('.').pop()?.toLowerCase();
    let language = "javascript";
    if (ext === "py") language = "python";
    else if (ext === "cpp") language = "cpp";
    else if (ext === "html") language = "html";
    else if (ext === "css") language = "css";
    else if (ext === "ts" || ext === "tsx") language = "typescript";
    else if (ext === "jsx") language = "javascript";

    if (socketRef.current) {
      socketRef.current.emit("create-file", { roomId, filename: newFileName, language });
    }

    setNewFileName("");
    setShowNewFileInput(false);
    toast.success(`File "${newFileName}" created!`);
  };

  const handleInviteMember = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail) return;

    setIsInviting(true);
    try {
      const res = await fetch(`${backendUrl}/api/rooms/${roomId}/members`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || "Collaborator invited!");
        setTerminalLogs((prev) => [
          ...prev,
          `[System]: Added collaborator ${trimmedEmail} to workspace #${roomId}.`,
        ]);
        setInviteEmail("");
        setShowInviteInput(false);
      } else {
        toast.error(data.message || "Failed to invite collaborator");
      }
    } catch (err) {
      console.error("Failed to invite collaborator:", err);
      toast.error("Error connecting to server");
    } finally {
      setIsInviting(false);
    }
  };

  const handleDeleteFile = (e: React.MouseEvent<HTMLButtonElement>, filename: string) => {
    e.stopPropagation();
    if (files.length <= 1) {
      toast.error("At least one file must remain in the workspace.");
      return;
    }

    if (window.confirm(`Are you sure you want to delete '${filename}'?`)) {
      if (socketRef.current) {
        socketRef.current.emit("delete-file", { roomId, filename });
      }
      toast.success(`File "${filename}" deleted.`);
    }
  };

  // Mouse Follower Glow Animation Engine
  useEffect(() => {
    if (!glowRef.current) return;
    const xTo = gsap.quickTo(glowRef.current, "x", { duration: 0.4, ease: "power3.out" });
    const yTo = gsap.quickTo(glowRef.current, "y", { duration: 0.4, ease: "power3.out" });

    const handleMouseMove = (e: MouseEvent) => {
      xTo(e.clientX);
      yTo(e.clientY);
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const tl = gsap.timeline();
      gsap.set([headerRef.current, sidebarRef.current, mainWorkspaceRef.current], { opacity: 0, y: -10 });
      tl.to(headerRef.current, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" })
        .to(sidebarRef.current, { opacity: 1, y: 0, duration: 0.5, ease: "power2.out" }, "-=0.3")
        .to(mainWorkspaceRef.current, { opacity: 1, y: 0, duration: 0.5, ease: "power2.out" }, "-=0.3");
    }, containerRef);
    return () => ctx.revert();
  }, []);

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      setIsCopied(true);
      setTerminalLogs((prev) => [...prev, `[System]: Room ID copied to local storage clipboard.`]);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      console.error(err);
    }
  };

  const runCode = async () => {
    setTerminalLogs((prev) => [...prev, `[Running]: Executing compiler engine for ${activeFile}...`]);
    
    try {
      const response = await fetch(`${backendUrl}/api/execute`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code, filename: activeFile }),
      });

      const data = (await response.json()) as ExecuteResponse;

      if (!response.ok || data.error) {
        const errMsg = data.error || data.message || `Execution failed (HTTP ${response.status})`;
        setTerminalLogs((prev) => [...prev, `[Execution Error]: ${errMsg}`]);
        return;
      }

      if (data.output) {
        const cleanLogs = data.output.trim().split("\n");
        setTerminalLogs((prev) => [...prev, ...cleanLogs]);
      }
    } catch (err) {
      console.error("Compilation execution pipeline error:", err);
      setTerminalLogs((prev) => [
        ...prev, 
        `[Error]: Failed to communicate with compiler backend infrastructure. Connection lost.`
      ]);
    }
  };

  const getHtmlPreviewDoc = () => {
    const htmlFile = files.find(f => f.name.endsWith('.html')) || { content: "" };
    const cssFile = files.find(f => f.name.endsWith('.css')) || { content: "" };
    const jsFile = files.find(f => f.name.endsWith('.js')) || { content: "" };

    return `
      <!DOCTYPE html>
      <html>
        <head>
          <style>${cssFile.content.replace(/<\/style>/gi, "<\\/style>")}</style>
        </head>
        <body style="background-color: #ffffff; color: #1a202c; padding: 16px; font-family: sans-serif;">
          ${htmlFile.content}
          <script>
            // Intercept console.log and errors
            window.console.log = function(...args) {
              window.parent.postMessage({ type: 'CONSOLE_LOG', data: args.join(' ') }, '*');
            };
            window.onerror = function(message) {
              window.parent.postMessage({ type: 'CONSOLE_ERROR', data: message }, '*');
            };
            try {
              ${jsFile.content.replace(/<\/script>/gi, "<\\/script>")}
            } catch(err) {
              console.error(err.message);
            }
          </script>
        </body>
      </html>
    `;
  };

  useEffect(() => {
    const handlePreviewMessages = (event: MessageEvent) => {
      if (!previewIframeRef.current || event.source !== previewIframeRef.current.contentWindow) {
        return;
      }
      if (event.data && event.data.type === 'CONSOLE_LOG') {
        setTerminalLogs(prev => [...prev, `[Iframe Preview Console]: ${String(event.data.data ?? "")}`]);
      }
      if (event.data && event.data.type === 'CONSOLE_ERROR') {
        setTerminalLogs(prev => [...prev, `[Iframe Preview Error]: ${String(event.data.data ?? "")}`]);
      }
    };
    window.addEventListener('message', handlePreviewMessages);
    return () => window.removeEventListener('message', handlePreviewMessages);
  }, []);

  const activeLang = getLanguageFromFilename(activeFile);
  const isReactWorkspace = files.some((f) => /\.(jsx|tsx)$/i.test(f.name));
  const isWebFileActive =
    isReactWorkspace || files.some((f) => f.name.endsWith(".html") || f.name.endsWith(".css"));

  // Debounced in-browser React (JSX/TSX) bundling with esbuild-wasm
  useEffect(() => {
    if (!isReactWorkspace) {
      setReactPreviewHtml("");
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsBundlingReact(true);
      const result = await bundleReactWorkspace(files);
      if (cancelled) return;
      setReactPreviewHtml(result.html);
      if (result.error) {
        setTerminalLogs((prev) => [...prev, `[React Build Error]: ${result.error}`]);
      }
      setIsBundlingReact(false);
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [files, isReactWorkspace, previewNonce]);

  const previewDoc = isReactWorkspace ? reactPreviewHtml : getHtmlPreviewDoc();

  const consolePanelElement = (
    <div className="h-full w-full bg-white/90 dark:bg-[#0b1324]/90 flex flex-col overflow-hidden">
      <div className="h-7 border-b border-slate-200/50 dark:border-[#3a494a]/50 bg-slate-100 dark:bg-[#070d18] flex items-center justify-between px-3 text-[11px] font-mono tracking-wider uppercase text-slate-400 dark:text-[#808e93] shrink-0">
        <div className="flex items-center gap-2">
          <TermIcon className="w-3 h-3 text-cyan-600 dark:text-[#00dce5]" />
          <span>Execution Console</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Dock Left"
            onClick={() => handleChangeTerminalPosition("left")}
            className={`p-1 rounded cursor-pointer transition-colors ${
              terminalPosition === "left"
                ? "bg-cyan-500/20 text-cyan-600 dark:text-[#00dce5]"
                : "hover:bg-slate-200 dark:hover:bg-[#2d3547]"
            }`}
          >
            <PanelLeft className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Dock Bottom"
            onClick={() => handleChangeTerminalPosition("bottom")}
            className={`p-1 rounded cursor-pointer transition-colors ${
              terminalPosition === "bottom"
                ? "bg-cyan-500/20 text-cyan-600 dark:text-[#00dce5]"
                : "hover:bg-slate-200 dark:hover:bg-[#2d3547]"
            }`}
          >
            <PanelBottom className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Dock Right"
            onClick={() => handleChangeTerminalPosition("right")}
            className={`p-1 rounded cursor-pointer transition-colors ${
              terminalPosition === "right"
                ? "bg-cyan-500/20 text-cyan-600 dark:text-[#00dce5]"
                : "hover:bg-slate-200 dark:hover:bg-[#2d3547]"
            }`}
          >
            <PanelRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Clear Console"
            onClick={() => setTerminalLogs([])}
            className="px-1.5 py-0.5 text-[10px] rounded hover:bg-slate-200 dark:hover:bg-[#2d3547] cursor-pointer"
          >
            Clear
          </button>
          <button
            type="button"
            title="Hide Console"
            onClick={handleToggleTerminal}
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#2d3547] cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4 font-mono text-[12px] space-y-1 text-slate-600 dark:text-[#a0aec0]">
        {terminalLogs.map((log, i) => (
          <div
            key={i}
            className={`${
              log.includes("[System]") || log.includes("[PQC]")
                ? "text-cyan-600 dark:text-cyan-400/80"
                : log.includes("[Running]")
                ? "text-amber-600 dark:text-amber-400/80"
                : log.includes("[Iframe Preview Error]") ||
                  log.includes("[Execution Error]") ||
                  log.includes("[React Build Error]")
                ? "text-red-600 dark:text-red-400/90"
                : log.includes("[Iframe Preview Console]")
                ? "text-purple-600 dark:text-purple-400/90"
                : "text-slate-600 dark:text-slate-300"
            }`}
          >
            {log}
          </div>
        ))}
      </div>
    </div>
  );

  const editorAndPreviewElement = (
    <div className="h-full w-full flex flex-col overflow-hidden">
      <div className="h-9 border-b border-slate-200 dark:border-[#3a494a] bg-white/60 dark:bg-[#0b1324]/60 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-2 text-[12px] font-mono text-slate-500 dark:text-[#b9caca]">
          <span className="text-emerald-400">●</span>
          <span>{activeFile}</span>
          {isReactWorkspace && (
            <span className="ml-2 px-1.5 py-0.5 text-[10px] rounded bg-cyan-500/10 text-cyan-600 dark:text-[#00dce5] border border-cyan-500/30">
              React JSX/TSX
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {terminalCollapsed && (
            <button
              type="button"
              onClick={handleToggleTerminal}
              className="px-2.5 py-1 rounded-sm border border-slate-200 dark:border-[#3a494a] text-[11px] font-mono text-slate-500 dark:text-[#b9caca] hover:text-cyan-600 dark:hover:text-[#00dce5] flex items-center gap-1.5 cursor-pointer"
            >
              <TermIcon className="w-3 h-3" />
              <span>Console</span>
            </button>
          )}
          {!isReactWorkspace && (
            <button
              onClick={runCode}
              className="bg-[#00dce5] hover:bg-[#63f7ff] text-[#003739] px-3 py-1 rounded-sm flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer shadow-[0_0_10px_rgba(0,220,229,0.1)]"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Run Script</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-hidden relative">
        <PanelGroup orientation="horizontal" className="h-full w-full">
          <Panel id="code-editor" defaultSize={isWebFileActive ? "55%" : "100%"} minSize="25%">
            <MonacoEditor
              height="100%"
              theme={editorTheme}
              language={activeLang}
              value={code}
              onChange={handleCodeChange}
              options={{
                automaticLayout: true,
                minimap: { enabled: minimaps },
                fontSize: fontSizes,
                wordWrap: wordWraps ? "on" : "off",
                suggestOnTriggerCharacters: true,
                lineNumbersMinChars: 3,
                padding: { top: 16 },
              }}
            />
          </Panel>

          {isWebFileActive && (
            <>
              <PanelResizeHandle className="w-1 bg-slate-200 dark:bg-[#3a494a]/70 hover:bg-cyan-500 dark:hover:bg-[#00dce5] transition-colors cursor-col-resize" />
              <Panel id="live-preview" defaultSize="45%" minSize="20%">
                <div className="h-full w-full bg-white flex flex-col">
                  <div className="h-7 bg-[#f7fafc] border-b border-[#cbd5e0] px-3 flex items-center justify-between shrink-0">
                    <span className="text-[10px] uppercase font-bold text-[#718096] tracking-wider font-mono">
                      {isReactWorkspace
                        ? isBundlingReact
                          ? "Live React Preview (Bundling...)"
                          : "Live React Preview"
                        : "Live Web Preview"}
                    </span>
                    <button
                      type="button"
                      title="Reload Preview"
                      onClick={() => setPreviewNonce((n) => n + 1)}
                      className="p-1 rounded text-[#718096] hover:text-[#1a202c] hover:bg-slate-200/70 transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isBundlingReact ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                  <iframe
                    key={previewNonce}
                    ref={previewIframeRef}
                    title={isReactWorkspace ? "Live React Preview Frame" : "Live Web Preview Frame"}
                    srcDoc={previewDoc}
                    className="flex-1 w-full border-none bg-white"
                    sandbox="allow-scripts"
                  />
                </div>
              </Panel>
            </>
          )}
        </PanelGroup>
      </div>
    </div>
  );

  return (
    <>
      <div ref={glowRef} className="pointer-events-none fixed w-96 h-96 rounded-full bg-[#63f7ff] opacity-5 blur-[100px] z-10" style={{ transform: "translate(-50%, -50%)", top: 0, left: 0 }} />

      <div ref={containerRef} className="bg-white text-slate-900 dark:bg-[#0b1324] dark:text-[#dae2fb] h-screen overflow-hidden flex flex-col font-sans antialiased z-0 relative"
        style={{
          backgroundSize: "40px 40px",
          backgroundImage: `linear-gradient(to right, rgba(0, 220, 229, 0.02) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 220, 229, 0.02) 1px, transparent 1px)`,
        }}
      >
        <header ref={headerRef} className="bg-white/90 dark:bg-[#0b1324]/90 backdrop-blur-md text-slate-900 dark:text-[#e9feff] border-b border-slate-200 dark:border-[#3a494a] flex justify-between items-center h-[36px] px-[16px] w-full shrink-0 z-50 relative">
          <div className="flex items-center">
            <button
              type="button"
              onClick={handleToggleSidebar}
              title={sidebarCollapsed ? "Show Sidebar (Ctrl+B)" : "Hide Sidebar (Ctrl+B)"}
              className="mr-3 p-1 rounded hover:bg-slate-100 dark:hover:bg-[#2d3547] text-slate-500 dark:text-[#b9caca] cursor-pointer transition-colors"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <span onClick={() => navigate("/room")} className="text-[16px] font-bold tracking-tight cursor-pointer hover:text-cyan-600 dark:hover:text-[#00dce5] transition-colors">HyperCode</span>
            <div className="h-4 w-px bg-slate-200 dark:bg-[#3a494a] mx-[16px]"></div>
            <div className="flex items-center gap-[8px] text-slate-500 dark:text-[#b9caca] text-[11px] font-mono tracking-wider">
              <span>Room ID: #{roomId}</span>
              <button onClick={copyRoomId} className={`hover:text-slate-900 dark:hover:text-[#e9feff] transition-colors hover:bg-slate-100 dark:hover:bg-[#2d3547] rounded-full p-1 opacity-80 cursor-pointer ${isCopied ? "text-emerald-400" : ""}`}>
                <Copy className="w-[12px] h-[12px]" />
              </button>
              {pqcActive && (
                <span
                  title="Hybrid Post-Quantum Encryption Active: X25519 + ML-KEM-768 + AES-256-GCM"
                  className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                >
                  <ShieldCheck className="w-3 h-3" />
                  PQC: ML-KEM-768
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-[8px]">
            <div className="flex -space-x-2 mr-[24px]">
              {clients.map((client, idx) => (
                <div key={client.socketId || idx} className="w-5 h-5 rounded-full border border-white dark:border-[#171f31] flex items-center justify-center text-[10px] font-bold uppercase tracking-tighter shadow-md select-none cursor-help"
                  style={{ backgroundColor: idx % 2 === 0 ? "#63f7ff" : "#fbb3c1", color: "#0b1324" }}
                  title={`${client.userName} ${client.userName === currentUserName ? "(You)" : ""}`}
                >
                  {client.userName ? client.userName.substring(0, 2) : "??"}
                </div>
              ))}
            </div>
            <button onClick={handleToggleTheme} className="hover:bg-slate-100 dark:hover:bg-[#2d3547] transition-colors text-slate-500 dark:text-[#b9caca] rounded-full p-1 opacity-80 cursor-pointer">
              <Moon className="w-[14px] h-[14px]" />
            </button>
            <button onClick={() => setShowSettingsModal(true)} className="hover:bg-slate-100 dark:hover:bg-[#2d3547] transition-colors text-slate-500 dark:text-[#b9caca] rounded-full p-1 opacity-80 cursor-pointer">
              <Settings className="w-[14px] h-[14px]" />
            </button>
          </div>
        </header>

        {showSettingsModal && (
          <EditorSettingsModal
            initialSettings={{
              theme: editorTheme,
              fontSize: fontSizes,
              wordWrap: wordWraps,
              minimap: minimaps,
              terminalPosition,
              sidebarCollapsed,
              terminalCollapsed,
            }}
            isSubmitting={isSavingSettings}
            onSave={handleSaveSettings}
            onCancel={() => setShowSettingsModal(false)}
          />
        )}

        <div className="flex-1 overflow-hidden relative z-20">
          <PanelGroup orientation="horizontal" className="h-full w-full">
            {!sidebarCollapsed && (
              <>
                <Panel id="sidebar" defaultSize="18%" minSize="12%" maxSize="35%">
                  <nav ref={sidebarRef} className="bg-slate-50/60 dark:bg-[#171f31]/40 backdrop-blur-md h-full w-full flex flex-col border-r border-slate-200 dark:border-[#3a494a] overflow-hidden">
                    <div className="p-[20px] border-b border-slate-200 dark:border-[#3a494a]">
                      <div className="flex items-center gap-[14px]">
                        <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#2d3547] border border-slate-200 dark:border-[#3a494a] flex items-center justify-center text-cyan-600 dark:text-[#63f7ff] shrink-0">
                          <FolderGit2 className="w-[16px] h-[16px]" />
                        </div>
                        <div className="truncate">
                          <h2 className="text-[11px] font-bold tracking-wider uppercase truncate">Workspace</h2>
                          <span className="text-[11px] text-slate-500 dark:text-[#b9caca] block mt-[2px]">main branch</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 border-b border-slate-200/60 dark:border-[#3a494a]/40 bg-slate-50 dark:bg-[#0f172a]/20">
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-400 dark:text-[#808e93] mb-2.5 px-2">
                        <div className="flex items-center gap-1.5">
                          <Users className="w-3 h-3 text-cyan-600 dark:text-[#00dce5]" />
                          <span>Active Peers ({clients.length})</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowInviteInput(!showInviteInput)}
                          title="Invite Collaborator by Email"
                          className="text-cyan-600 dark:text-[#63f7ff] hover:text-slate-900 dark:hover:text-[#e9feff] transition-colors cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {showInviteInput && (
                        <form onSubmit={handleInviteMember} className="px-2 pb-3 flex gap-1.5">
                          <input
                            type="email"
                            autoFocus
                            required
                            placeholder="friend@email.com"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            disabled={isInviting}
                            className="flex-1 min-w-0 bg-white dark:bg-[#0b1324] text-[11px] text-slate-900 dark:text-[#e9feff] px-2 py-1 rounded border border-slate-200 dark:border-[#3a494a] focus:outline-none focus:border-cyan-500 dark:focus:border-[#63f7ff] font-mono"
                          />
                          <button
                            type="submit"
                            disabled={isInviting}
                            className="px-2 py-1 rounded bg-[#00dce5] text-[#003739] text-[10px] font-bold uppercase hover:bg-[#63f7ff] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isInviting ? "..." : "Add"}
                          </button>
                        </form>
                      )}

                      <div className="space-y-1.5 max-h-32 overflow-y-auto px-2">
                        {clients.map((peer) => (
                          <div key={peer.socketId} className="flex items-center gap-2 text-[12px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                            <span className={`truncate ${peer.userName === currentUserName ? "text-cyan-600 dark:text-[#63f7ff] font-medium" : "text-slate-500 dark:text-[#b9caca]"}`}>
                              {peer.userName} {peer.userName === currentUserName && "(you)"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 space-y-2">
                      <div className="flex justify-between items-center px-2 mb-2">
                        <span className="text-[10px] uppercase tracking-widest text-slate-400 dark:text-[#808e93] block">Files</span>
                        <button
                          onClick={() => setShowNewFileInput(!showNewFileInput)}
                          title="New File (e.g. App.jsx, index.html, main.py)"
                          className="text-cyan-600 dark:text-[#63f7ff] hover:text-slate-900 dark:hover:text-[#e9feff] transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {showNewFileInput && (
                        <form onSubmit={handleCreateFile} className="px-2 pb-2">
                          <input
                            type="text"
                            autoFocus
                            placeholder="e.g. App.jsx or index.html"
                            value={newFileName}
                            onChange={(e) => setNewFileName(e.target.value)}
                            className="w-full bg-white dark:bg-[#0b1324] text-[11px] text-slate-900 dark:text-[#e9feff] px-2 py-1 rounded border border-slate-200 dark:border-[#3a494a] focus:outline-none focus:border-cyan-500 dark:focus:border-[#63f7ff] font-mono"
                          />
                        </form>
                      )}

                      <div className="space-y-1">
                        {files.map((file) => (
                          <div
                            key={file.name}
                            onClick={() => handleSelectFile(file.name)}
                            className={`group flex items-center justify-between px-2 py-1.5 rounded text-[12px] font-mono cursor-pointer transition-all border-l-2 ${
                              file.name === activeFile
                                ? "bg-slate-100 dark:bg-[#2d3547]/50 text-slate-900 dark:text-[#e9feff] border-cyan-500 dark:border-[#63f7ff]"
                                : "text-slate-500 dark:text-[#b9caca] border-transparent hover:bg-slate-100 dark:hover:bg-[#2d3547]/20"
                            }`}
                          >
                            <div className="flex items-center gap-2 truncate">
                              {getFileIcon(file.name)}
                              <span className="truncate">{file.name}</span>
                            </div>
                            <button
                              onClick={(e) => handleDeleteFile(e, file.name)}
                              className="opacity-40 group-hover:opacity-100 hover:text-red-400 p-0.5 rounded transition-all cursor-pointer shrink-0"
                              style={{ visibility: files.length > 1 ? "visible" : "hidden" }}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </nav>
                </Panel>
                <PanelResizeHandle className="w-1 bg-slate-200 dark:bg-[#3a494a]/70 hover:bg-cyan-500 dark:hover:bg-[#00dce5] transition-colors cursor-col-resize" />
              </>
            )}

            <Panel id="main-workspace" minSize="40%">
              <main ref={mainWorkspaceRef} className="h-full w-full flex flex-col overflow-hidden bg-slate-50/60 dark:bg-[#0e1726]/40 backdrop-blur-xs">
                {terminalCollapsed ? (
                  editorAndPreviewElement
                ) : terminalPosition === "bottom" ? (
                  <PanelGroup orientation="vertical" className="h-full w-full">
                    <Panel id="workspace-top" defaultSize="72%" minSize="30%">
                      {editorAndPreviewElement}
                    </Panel>
                    <PanelResizeHandle className="h-1 bg-slate-200 dark:bg-[#3a494a]/70 hover:bg-cyan-500 dark:hover:bg-[#00dce5] transition-colors cursor-row-resize" />
                    <Panel id="console-bottom" defaultSize="28%" minSize="12%" maxSize="65%">
                      {consolePanelElement}
                    </Panel>
                  </PanelGroup>
                ) : terminalPosition === "left" ? (
                  <PanelGroup orientation="horizontal" className="h-full w-full">
                    <Panel id="console-left" defaultSize="28%" minSize="15%" maxSize="55%">
                      {consolePanelElement}
                    </Panel>
                    <PanelResizeHandle className="w-1 bg-slate-200 dark:bg-[#3a494a]/70 hover:bg-cyan-500 dark:hover:bg-[#00dce5] transition-colors cursor-col-resize" />
                    <Panel id="workspace-right" defaultSize="72%" minSize="35%">
                      {editorAndPreviewElement}
                    </Panel>
                  </PanelGroup>
                ) : (
                  <PanelGroup orientation="horizontal" className="h-full w-full">
                    <Panel id="workspace-left" defaultSize="72%" minSize="35%">
                      {editorAndPreviewElement}
                    </Panel>
                    <PanelResizeHandle className="w-1 bg-slate-200 dark:bg-[#3a494a]/70 hover:bg-cyan-500 dark:hover:bg-[#00dce5] transition-colors cursor-col-resize" />
                    <Panel id="console-right" defaultSize="28%" minSize="15%" maxSize="55%">
                      {consolePanelElement}
                    </Panel>
                  </PanelGroup>
                )}
              </main>
            </Panel>
          </PanelGroup>
        </div>
      </div>
    </>
  );
}

export default Editor;
