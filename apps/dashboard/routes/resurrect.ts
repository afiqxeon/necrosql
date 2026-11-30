import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import { extractLegacyAst } from "@necrosql/ast-extractor";
import { readRequestBody } from "../lib/http.js";
import type { BenchmarkId } from "../lib/oracle.js";
import { pool } from "../lib/pool.js";
import { synthesizeResurrectedTs } from "../lib/synthesizer.js";

const FORBIDDEN_SQL_PATTERN =
  /\b(COMMIT|ROLLBACK|SAVEPOINT|COPY|ALTER\s+SYSTEM|CREATE\s+ROLE|ALTER\s+ROLE|DROP\s+DATABASE|DROP\s+SCHEMA|DROP\s+FUNCTION|TRUNCATE|pg_execute_server_program|pg_read_file|pg_ls_dir|lo_import|lo_export)\b/i;

function assertSafePlpgsqlFunction(sql: string): void {
  const stripped = sql
    .replace(/--[^\r\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();

  if (!/^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/i.test(stripped)) {
    throw new Error(
      "Only CREATE [OR REPLACE] FUNCTION ... LANGUAGE plpgsql definitions are permitted in the sandbox.",
    );
  }

  const forbiddenMatch = stripped.match(FORBIDDEN_SQL_PATTERN);
  if (forbiddenMatch) {
    throw new Error(
      `Disallowed SQL statement or system function detected: ${forbiddenMatch[1].toUpperCase()}.`,
    );
  }
}

export async function handleResurrect(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  try {
    const body = await readRequestBody(req, 65536);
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

    assertSafePlpgsqlFunction(sql);

    // 1. Validate syntax directly in PostgreSQL 16 Sandbox (rollback-safe + 2s timeout)
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '2000'");
      await client.query(sql);
      await client.query("ROLLBACK");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // 2. Extract AST & EARS using legacy AST extractor from isolated temp file
    const tempPath = path.join("/tmp", `necrosql_${crypto.randomUUID()}.sql`);
    let analysis: ReturnType<typeof extractLegacyAst>;
    try {
      fs.writeFileSync(tempPath, sql, "utf-8");
      analysis = extractLegacyAst(tempPath);
      analysis.fileName = filename;
    } finally {
      fs.rmSync(tempPath, { force: true });
    }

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
}
