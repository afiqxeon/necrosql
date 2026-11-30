import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import { extractLegacyAst } from "../../../packages/ast-extractor/src/index.js";

export function handleWorkspace(
  _req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  const ast = extractLegacyAst("legacy-corpses/payroll_1998.sql");
  const tsSource = fs.readFileSync(
    path.resolve("packages/resurrected-services/src/payroll1998.ts"),
    "utf-8",
  );
  const samples = [
    {
      filename: "payroll_1998.sql",
      title: "ERP-98 Payroll Batch",
      description: "Overtime multipliers, progressive tax brackets & HALF_UP rounding",
      isOracleBacked: true,
      code: ast.rawSource,
    },
    {
      filename: "invoice_tax_1998.sql",
      title: "ERP-98 Invoice & Tiered Tax",
      description: "Tiered volume discounts, tax rate & ROUND(..., 2)",
      isOracleBacked: true,
      code: fs.readFileSync(
        path.resolve("legacy-corpses/invoice_tax_1998.sql"),
        "utf-8",
      ),
    },
    {
      filename: "loan_interest_1998.sql",
      title: "Bank-98 Daily Loan Interest",
      description: "Daily 365-day interest accrual, grace period & late fees",
      isOracleBacked: true,
      code: fs.readFileSync(
        path.resolve("legacy-corpses/loan_interest_1998.sql"),
        "utf-8",
      ),
    },
  ];
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      ast,
      tsSource,
      tsCode: tsSource,
      tsFilename: "payroll1998.ts",
      sql: ast.rawSource,
      analysis: ast,
      samples,
    }),
  );
}
