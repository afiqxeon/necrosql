import fs from "node:fs";
import path from "node:path";
import type http from "node:http";

const KIRO_ARTIFACT_ALLOWLIST: Record<
  string,
  { filePath: string; title: string }
> = {
  specs: {
    filePath: ".kiro/specs/necrosql-resurrection/requirements.md",
    title: "Kiro EARS Specification",
  },
  steering: {
    filePath: ".kiro/steering/resurrection-guardrails.md",
    title: "Kiro Steering Guardrails",
  },
  hooks: {
    filePath: ".kiro/hooks/pbt-on-resurrect.kiro.hook",
    title: "Kiro PBT Agent Hook",
  },
};

export function handleKiroArtifact(
  _req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
): void {
  const type = (url.searchParams.get("type") ?? "").trim();
  if (!Object.hasOwn(KIRO_ARTIFACT_ALLOWLIST, type)) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "Invalid artifact type. Allowed values: specs, steering, hooks.",
      }),
    );
    return;
  }

  const entry = KIRO_ARTIFACT_ALLOWLIST[type];
  const absolutePath = path.resolve(entry.filePath);
  if (!fs.existsSync(absolutePath)) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: `Artifact not found: ${entry.filePath}` }));
    return;
  }

  const content = fs.readFileSync(absolutePath, "utf-8");
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      type,
      title: entry.title,
      filePath: entry.filePath,
      content,
    }),
  );
}
