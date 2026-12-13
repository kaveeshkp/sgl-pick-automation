// Node-only local preview of the deployed frontend and Vercel API handlers.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../cloud/node-adapter.mjs";
import { gateway, passwordService } from "../cloud/hosting.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  if(process.env.SGL_LOCAL_PREVIEW!=='true')process.loadEnvFile(path.join(root, "cloud/.env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const folder = path.join(root, "frontend/dist"),
  port = Number(process.env.PORT || 18082);
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  if (pathname.startsWith("/api/"))
    return serve(
      req,
      res,
      ["/api/password", "/api/internal/password"].includes(pathname)
        ? passwordService
        : gateway,
      process.env,
    );
  const file = path.resolve(
    folder,
    "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname),
  );
  if (!file.startsWith(folder + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    if (!(await stat(file)).isFile()) throw Error();
    res.setHeader(
      "Content-Type",
      mime[path.extname(file)] || "application/octet-stream",
    );
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end("Not found. Run npm run build first.");
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    `SGL preview: http://127.0.0.1:${port}. API authentication requires matching Worker/D1 settings in cloud/.env.`,
  ),
);
server.on('error',error=>{console.error(error.code==='EADDRINUSE'?`Port ${port} is already in use. Stop the earlier preview first.`:error.message);process.exitCode=1;});
