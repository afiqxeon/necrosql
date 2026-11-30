import type http from "node:http";
import { readRequestBody } from "../lib/http.js";
import { normalizeBenchmark, runDifferentialPbt } from "../lib/oracle.js";

export async function handlePbtRun(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
): Promise<void> {
  try {
    const body = await readRequestBody(req, 16384);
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
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Invalid request";
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: message }));
  }
}
