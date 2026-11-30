import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import { extractLegacyAst } from "../../../packages/ast-extractor/src/index.js";
import type { BenchmarkId } from "../lib/oracle.js";
import { pool } from "../lib/pool.js";
import { synthesizeResurrectedTs } from "../lib/synthesizer.js";

export function handleResurrect(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  let body = "";
  req.on("data", (chunk: Buffer) => {
    body += chunk.toString();
  });
  req.on("end", async () => {
    try {
      const parsed = JSON.parse(body || "{}") as {
        filename?: string;
        sql?: string;
      };

      const filename = (parsed.filename || "custom_legacy.sql").trim();
      const sql = (parsed.sql || "").trim();

      if (!sql) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "SQL source cannot be empty." }));
        return;
      }

      // 1. Validate syntax directly in PostgreSQL 16 Sandbox (rollback-safe)
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }

      // 2. Extract AST & EARS using legacy AST extractor from temporary file
      const tempPath = path.join("/tmp", "necrosql_custom.sql");
      fs.writeFileSync(tempPath, sql, "utf-8");
      const analysis = extractLegacyAst(tempPath);
      analysis.fileName = filename;

      const { tsFilename, tsCode } = synthesizeResurrectedTs(sql, analysis);
      const combined = `${sql}\n${analysis.functionName || ""}`.toLowerCase();
      let activeBenchmark: BenchmarkId | null = null;
      if (combined.includes("sp_calc_payroll_1998")) {
        activeBenchmark = "payroll_1998";
      } else if (combined.includes("sp_calc_invoice_1998")) {
        activeBenchmark = "invoice_tax_1998";
      } else if (combined.includes("sp_calc_loan_interest_1998")) {
        activeBenchmark = "loan_interest_1998";
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          filename,
          sql,
          analysis,
          tsFilename,
          tsCode,
          activeBenchmark,
          pgValidated: true,
        }),
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to parse or validate SQL";
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    }
  });
}
