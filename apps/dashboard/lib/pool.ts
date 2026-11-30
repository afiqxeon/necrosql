import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { getRequiredDatabaseUrl } from "@necrosql/resurrected-services";

export const PORT = Number(process.env.PORT ?? "3001");
export const DATABASE_URL = getRequiredDatabaseUrl();

export const pool = new Pool({ connectionString: DATABASE_URL });

const LEGACY_PROCEDURE_FILES: readonly string[] = [
  "legacy-corpses/payroll_1998.sql",
  "legacy-corpses/invoice_tax_1998.sql",
  "legacy-corpses/loan_interest_1998.sql",
];

/**
 * Idempotently registers all 3 legacy PL/pgSQL procedures in PostgreSQL 16
 * on dashboard startup so Live Proof Lab works even on an existing volume.
 */
export async function ensureLegacyProceduresRegistered(): Promise<void> {
  for (const relPath of LEGACY_PROCEDURE_FILES) {
    const sql = fs.readFileSync(path.resolve(relPath), "utf-8");
    await pool.query(sql);
  }
  console.log(
    "Registered all 3 legacy PL/pgSQL procedures in PostgreSQL 16:",
    LEGACY_PROCEDURE_FILES.join(", "),
  );
}
