import type http from "node:http";

/**
 * Reads an HTTP request body up to maxBytes, rejecting oversized payloads.
 */
export function readRequestBody(
  req: http.IncomingMessage,
  maxBytes = 65536,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    let settled = false;

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        req.destroy();
        reject(new Error(`Request payload exceeds ${maxBytes} byte limit.`));
        return;
      }
      body += chunk.toString("utf-8");
    });

    req.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(body);
      }
    });

    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}
