// Offline desktop shell. Serves app/ from disk on a random loopback port and blocks every other request.
// (A custom app:// scheme is not enough: itk-wasm's bundled axios only fetches http(s) URLs.)
import {app, BrowserWindow, session, shell} from "electron";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app");
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".zst": "application/octet-stream",
};
// Same policy as app/_headers for the hosted version.
const csp = (await readFile(path.join(root, "_headers"), "utf8")).match(/Content-Security-Policy: (.*)/)[1];

// Only static app files are served here; study files are read by the renderer and never pass through it.
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const file = path.normalize(path.join(root, pathname.endsWith("/") ? pathname + "index.html" : pathname));
  try {
    if (!file.startsWith(root + path.sep)) throw new Error("outside app");
    const body = await readFile(file);
    response.writeHead(200, {"Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff"});
    response.end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

app.whenReady().then(() => {
  // Nothing leaves the machine: only the bundled app and in-memory blob/data URLs are allowed.
  session.defaultSession.webRequest.onBeforeRequest(({url}, callback) =>
    callback({cancel: !(url.startsWith(origin + "/") || /^(blob|data|devtools):/.test(url))}));
  const window = new BrowserWindow({width: 1440, height: 960, backgroundColor: "#11171b", title: "MRI viewer", webPreferences: {sandbox: true, contextIsolation: true}});
  window.webContents.setWindowOpenHandler(({url}) => { if (url.startsWith("https://")) shell.openExternal(url); return {action: "deny"}; });
  window.webContents.on("will-navigate", (event, url) => { if (!url.startsWith(origin + "/")) event.preventDefault(); });
  window.loadURL(origin + "/");
});
app.on("window-all-closed", () => app.quit());
