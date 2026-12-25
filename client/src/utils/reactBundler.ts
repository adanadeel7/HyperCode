import * as esbuild from "esbuild-wasm";
import esbuildWasmUrl from "esbuild-wasm/esbuild.wasm?url";

export interface BundlerWorkspaceFile {
  name: string;
  content: string;
}

export interface ReactBundleResult {
  html: string;
  error?: string;
}

let initPromise: Promise<void> | null = null;

async function ensureEsbuildInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = esbuild.initialize({
      wasmURL: esbuildWasmUrl,
      worker: true,
    });
  }
  await initPromise;
}

function findEntryFile(files: BundlerWorkspaceFile[]): BundlerWorkspaceFile | undefined {
  const priority = ["index.tsx", "index.jsx", "main.tsx", "main.jsx", "App.tsx", "App.jsx"];
  for (const candidate of priority) {
    const found = files.find((f) => f.name.toLowerCase() === candidate.toLowerCase());
    if (found) return found;
  }
  return files.find((f) => /\.(jsx|tsx)$/i.test(f.name));
}

function resolveLocalFile(
  importPath: string,
  fileMap: Map<string, BundlerWorkspaceFile>
): BundlerWorkspaceFile | undefined {
  const cleaned = importPath.replace(/^\.\//, "").replace(/^\//, "");
  const candidates = [
    cleaned,
    `${cleaned}.tsx`,
    `${cleaned}.jsx`,
    `${cleaned}.ts`,
    `${cleaned}.js`,
    `${cleaned}.css`,
  ];
  for (const name of candidates) {
    const match = fileMap.get(name);
    if (match) return match;
  }
  return undefined;
}

function getLoader(filename: string): esbuild.Loader {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".ts")) return "ts";
  if (lower.endsWith(".jsx")) return "jsx";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".json")) return "json";
  return "js";
}

function escapeScriptClose(code: string): string {
  return code.replace(/<\/script>/gi, "<\\/script>");
}

function escapeStyleClose(css: string): string {
  return css.replace(/<\/style>/gi, "<\\/style>");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildErrorHtml(errorMessage: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <style>
      body { margin: 0; padding: 20px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #1a0b12; color: #fecaca; }
      .card { border: 1px solid #ef4444; background: #2b1019; border-radius: 8px; padding: 16px; }
      .title { font-size: 13px; font-weight: 700; color: #f87171; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.05em; }
      pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="title">React Build Error</div>
      <pre>${escapeHtml(errorMessage)}</pre>
    </div>
  </body>
</html>`;
}

/**
 * Bundles a multi-file React (JSX/TSX) workspace completely inside the browser
 * using esbuild-wasm and returns a self-contained srcDoc HTML string for the sandboxed iframe.
 */
export async function bundleReactWorkspace(
  files: BundlerWorkspaceFile[]
): Promise<ReactBundleResult> {
  const entryFile = findEntryFile(files);
  if (!entryFile) {
    return {
      html: buildErrorHtml("No .jsx or .tsx file found in workspace."),
      error: "No .jsx or .tsx file found in workspace.",
    };
  }

  try {
    await ensureEsbuildInitialized();

    const fileMap = new Map<string, BundlerWorkspaceFile>();
    for (const f of files) {
      fileMap.set(f.name, f);
    }

    const externalPackages = new Set<string>();
    const collectedCss: string[] = [];

    // Include any standalone .css files in the workspace automatically
    for (const f of files) {
      if (f.name.toLowerCase().endsWith(".css")) {
        collectedCss.push(f.content);
      }
    }

    const isDirectRootEntry =
      /createRoot\s*\(|ReactDOM\.render\s*\(/.test(entryFile.content);

    const syntheticEntry = isDirectRootEntry
      ? `import "./${entryFile.name}";`
      : `
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./${entryFile.name}";

class HyperCodeErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    window.parent.postMessage({ type: "CONSOLE_ERROR", data: error?.message || String(error) }, "*");
  }
  render() {
    if (this.state.error) {
      return React.createElement(
        "div",
        { style: { padding: "16px", fontFamily: "monospace", color: "#b91c1c", background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: "8px" } },
        React.createElement("strong", null, "Runtime Error: "),
        this.state.error.message || String(this.state.error)
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    React.createElement(HyperCodeErrorBoundary, null, React.createElement(App))
  );
}
`;

    const virtualFsPlugin: esbuild.Plugin = {
      name: "hypercode-virtual-fs",
      setup(build) {
        build.onResolve({ filter: /^virtual:entry$/ }, () => ({
          path: "virtual:entry",
          namespace: "virtual-entry",
        }));

        build.onLoad({ filter: /.*/, namespace: "virtual-entry" }, () => ({
          contents: syntheticEntry,
          loader: "tsx",
        }));

        // Local relative imports (./Button, ./styles.css, etc.)
        build.onResolve({ filter: /^\.\.?\/|^\// }, (args) => {
          const match = resolveLocalFile(args.path, fileMap);
          if (!match) {
            return {
              errors: [{ text: `Could not resolve local file "${args.path}" in workspace.` }],
            };
          }
          return { path: match.name, namespace: "workspace-file" };
        });

        build.onLoad({ filter: /.*/, namespace: "workspace-file" }, (args) => {
          const file = fileMap.get(args.path);
          if (!file) {
            return { errors: [{ text: `File not found: ${args.path}` }] };
          }
          if (file.name.toLowerCase().endsWith(".css")) {
            return { contents: "", loader: "js" };
          }
          return {
            contents: file.content,
            loader: getLoader(file.name),
          };
        });

        // External bare npm imports (react, react-dom/client, lucide-react, etc.)
        build.onResolve({ filter: /^[^./]/ }, (args) => {
          externalPackages.add(args.path);
          return { path: args.path, external: true };
        });
      },
    };

    const result = await esbuild.build({
      entryPoints: ["virtual:entry"],
      bundle: true,
      write: false,
      format: "esm",
      jsx: "automatic",
      jsxImportSource: "react",
      target: ["es2020"],
      plugins: [virtualFsPlugin],
    });

    const bundledJs = result.outputFiles?.[0]?.text || "";

    // Build import map resolving React 18 + any extra bare packages via esm.sh
    const importsMap: Record<string, string> = {
      react: "https://esm.sh/react@18.3.1",
      "react/jsx-runtime": "https://esm.sh/react@18.3.1/jsx-runtime",
      "react/jsx-dev-runtime": "https://esm.sh/react@18.3.1/jsx-dev-runtime",
      "react-dom": "https://esm.sh/react-dom@18.3.1",
      "react-dom/client": "https://esm.sh/react-dom@18.3.1/client",
    };

    for (const pkg of externalPackages) {
      if (!importsMap[pkg]) {
        importsMap[pkg] = `https://esm.sh/${pkg}?deps=react@18.3.1,react-dom@18.3.1`;
      }
    }

    const html = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #0f172a; }
      ${escapeStyleClose(collectedCss.join("\n"))}
    </style>
    <script type="importmap">
      ${JSON.stringify({ imports: importsMap })}
    </script>
  </head>
  <body>
    <div id="root"></div>
    <script>
      window.console.log = function(...args) {
        window.parent.postMessage({ type: 'CONSOLE_LOG', data: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ') }, '*');
      };
      window.console.error = function(...args) {
        window.parent.postMessage({ type: 'CONSOLE_ERROR', data: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ') }, '*');
      };
      window.onerror = function(message) {
        window.parent.postMessage({ type: 'CONSOLE_ERROR', data: String(message) }, '*');
      };
      window.addEventListener('unhandledrejection', function(event) {
        window.parent.postMessage({ type: 'CONSOLE_ERROR', data: String(event.reason) }, '*');
      });
    </script>
    <script type="module">
      ${escapeScriptClose(bundledJs)}
    </script>
  </body>
</html>`;

    return { html };
  } catch (err: any) {
    const message = err?.message || String(err);
    return {
      html: buildErrorHtml(message),
      error: message,
    };
  }
}
