import type http from "node:http";
import { normalizeBenchmark, runDifferentialPbt } from "../lib/oracle.js";

export function handlePbtRun(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
): void {
  let body = "";
  req.on("data", (chunk: Buffer) => {
    body += chunk.toString();
  });
  req.on("end", async () => {
    let parsed: { benchmark?: string; procedure?: string } = {};
    try {
      if (body) parsed = JSON.parse(body);
    } catch {
      // Ignore empty/non-JSON body
    }
    const mode =
      url.searchParams.get("mode") === "naive" ? "naive" : "resurrected";
    const runs = Math.min(Number(url.searchParams.get("runs") ?? "1000"), 5000);
    const benchmark = normalizeBenchmark(
      url.searchParams.get("benchmark") ??
        url.searchParams.get("procedure") ??
        parsed.benchmark ??
        parsed.procedure,
    );
    const report = await runDifferentialPbt(mode, runs, benchmark);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(report));
  });
}
