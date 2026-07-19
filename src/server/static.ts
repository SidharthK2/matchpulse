import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

const APP_BASE_PATH = "/matchpulse";

/** The Pages build uses /matchpulse/ as its asset base. Accept that prefix
 * locally too, so the same build remains usable with the real demo server. */
function stripAppBasePath(pathname: string): string {
  if (pathname === APP_BASE_PATH || pathname === `${APP_BASE_PATH}/`)
    return "/";
  if (pathname.startsWith(`${APP_BASE_PATH}/`)) {
    return pathname.slice(APP_BASE_PATH.length);
  }
  return pathname;
}

const PLACEHOLDER_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>MatchPulse (mock demo mode)</title>
  </head>
  <body style="font-family: system-ui, sans-serif; margin: 3rem; color: #111;">
    <h1>MatchPulse — UI not built yet</h1>
    <p>The server is running in mock demo mode on port 8787, but
      <code>app/dist</code> does not exist (the UI has not been built).</p>
    <p>Connect a WebSocket client to <code>/ws</code> — it will receive the
      full <code>DemoState</code> snapshot on connect and after every state
      change, per <code>docs/CONTRACTS.md</code> section 4.</p>
    <p>Send <code>{"type":"start"}</code> to begin the mock replay, and
      <code>{"type":"predict","wallet":"A","prediction":"YES"}</code> to
      submit a prediction once a market is open.</p>
  </body>
</html>
`;

/**
 * Serves the built UI from app/dist at GET / (and its static assets), or a
 * minimal placeholder page if app/dist doesn't exist yet (the UI is owned
 * by a different component and may not be built during engine development).
 */
export function serveStatic(
  appDistDir: string,
  req: IncomingMessage,
  res: ServerResponse
): void {
  if (!existsSync(appDistDir)) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(PLACEHOLDER_HTML);
    return;
  }

  const url = new URL(req.url ?? "/", "http://localhost");
  const pathname = stripAppBasePath(url.pathname);
  let relativePath = pathname === "/" ? "/index.html" : pathname;

  // Prevent path traversal outside app/dist.
  const safeRelative = normalize(relativePath).replace(/^(\.\.[/\\])+/, "");
  let filePath = join(appDistDir, safeRelative);
  if (!filePath.startsWith(appDistDir + sep) && filePath !== appDistDir) {
    res.writeHead(403);
    res.end("forbidden");
    return;
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // SPA fallback: serve index.html for unknown routes, if it exists.
    const indexPath = join(appDistDir, "index.html");
    if (existsSync(indexPath)) {
      filePath = indexPath;
    } else {
      res.writeHead(404);
      res.end("not found");
      return;
    }
  }

  const contentType =
    MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": contentType });
  createReadStream(filePath).pipe(res);
}
