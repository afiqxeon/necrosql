import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PORT, ensureLegacyProceduresRegistered } from "./lib/pool.js";
import { handleCompare } from "./routes/compare.js";
import { handleKiroArtifact } from "./routes/kiroArtifact.js";
import { handlePbtRun } from "./routes/pbt.js";
import { handleResurrect } from "./routes/resurrect.js";
import { handleSandboxCompare } from "./routes/sandboxCompare.js";
import { handleWorkspace } from "./routes/workspace.js";

const STATIC_ASSETS: Record<string, { file: string; contentType: string }> = {
  "/": {
    file: "apps/dashboard/public/index.html",
    contentType: "text/html; charset=utf-8",
  },
  "/styles.css": {
    file: "apps/dashboard/public/styles.css",
    contentType: "text/css; charset=utf-8",
  },
  "/app.js": {
    file: "apps/dashboard/public/app.js",
    contentType: "application/javascript; charset=utf-8",
  },
};

const server = http.createServer(
  async (req: http.IncomingMessage, res: http.ServerResponse) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

    if (req.method === "GET" && url.pathname in STATIC_ASSETS) {
      const asset = STATIC_ASSETS[url.pathname];
      const filePath = path.resolve(asset.file);
      if (fs.existsSync(filePath)) {
        res.writeHead(200, { "Content-Type": asset.contentType });
        res.end(fs.readFileSync(filePath, "utf-8"));
      } else {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/workspace") {
      handleWorkspace(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/kiro-artifact") {
      handleKiroArtifact(req, res, url);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/pbt/run") {
      handlePbtRun(req, res, url);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/compare") {
      handleCompare(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/sandbox/compare") {
      handleSandboxCompare(req, res);
      return;
    }

    if (
      req.method === "POST" &&
      (url.pathname === "/api/resurrect" || req.url === "/api/resurrect")
    ) {
      handleResurrect(req, res);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  },
);

ensureLegacyProceduresRegistered()
  .catch((err) => {
    console.error("Failed to register legacy procedures on startup:", err);
  })
  .finally(() => {
    server.listen(PORT, "0.0.0.0", () => {
      console.log(
        `NecroSQL Necromancy Lab Dashboard listening at http://localhost:${PORT}`,
      );
    });
  });
