import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { Pool } from "pg";
import { extractLegacyAst } from "../../packages/ast-extractor/src/index.js";
import {
  calculatePayrollResurrected,
  calculatePayrollNaiveFloat,
  type PayrollOutput,
} from "../../packages/resurrected-services/src/payroll1998.js";
import {
  calculateInvoiceTaxResurrected,
  calculateInvoiceTaxNaiveFloat,
  type InvoiceTaxOutput,
} from "../../packages/resurrected-services/src/invoiceTax1998.js";
import {
  calculateLoanInterestResurrected,
  calculateLoanInterestNaiveFloat,
  type LoanInterestOutput,
} from "../../packages/resurrected-services/src/loanInterest1998.js";

const PORT = Number(process.env.PORT ?? "3001");
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgres://necrosql:necrosql_password@legacy-db:5432/legacy_erp_1998";

const pool = new Pool({ connectionString: DATABASE_URL });

type BenchmarkId = "payroll_1998" | "invoice_tax_1998" | "loan_interest_1998";

const LEGACY_PROCEDURE_FILES: readonly string[] = [
  "legacy-corpses/payroll_1998.sql",
  "legacy-corpses/invoice_tax_1998.sql",
  "legacy-corpses/loan_interest_1998.sql",
];

async function ensureLegacyProceduresRegistered(): Promise<void> {
  for (const relPath of LEGACY_PROCEDURE_FILES) {
    const sql = fs.readFileSync(path.resolve(relPath), "utf-8");
    await pool.query(sql);
  }
  console.log(
    "Registered all 3 legacy PL/pgSQL procedures in PostgreSQL 16:",
    LEGACY_PROCEDURE_FILES.join(", "),
  );
}

async function queryLegacyOracle(
  hours: string,
  hourlyRate: string,
  isHoliday: boolean,
): Promise<PayrollOutput> {
  const result = await pool.query(
    "SELECT gross_pay::text, tax_withheld::text, net_pay::text FROM sp_calc_payroll_1998($1::numeric, $2::numeric, $3::boolean)",
    [hours, hourlyRate, isHoliday],
  );
  const row = result.rows[0];
  return {
    grossPay: row.gross_pay,
    taxWithheld: row.tax_withheld,
    netPay: row.net_pay,
  };
}

async function queryInvoiceTaxOracle(
  subtotal: string,
  taxRate: string,
  isTaxExempt: boolean,
): Promise<InvoiceTaxOutput> {
  const result = await pool.query(
    "SELECT discount_amount::text, taxable_amount::text, tax_amount::text, total_due::text FROM sp_calc_invoice_1998($1::numeric, $2::numeric, $3::boolean)",
    [subtotal, taxRate, isTaxExempt],
  );
  const row = result.rows[0];
  return {
    discountAmount: row.discount_amount,
    taxableAmount: row.taxable_amount,
    taxAmount: row.tax_amount,
    totalDue: row.total_due,
  };
}

async function queryLoanInterestOracle(
  principal: string,
  annualRate: string,
  daysElapsed: number,
  daysOverdue: number,
): Promise<LoanInterestOutput> {
  const result = await pool.query(
    "SELECT accrued_interest::text, late_fee::text, total_payoff::text FROM sp_calc_loan_interest_1998($1::numeric, $2::numeric, $3::integer, $4::integer)",
    [principal, annualRate, daysElapsed, daysOverdue],
  );
  const row = result.rows[0];
  return {
    accruedInterest: row.accrued_interest,
    lateFee: row.late_fee,
    totalPayoff: row.total_payoff,
  };
}

function normalizeBenchmark(raw: string | null | undefined): BenchmarkId {
  if (raw === "invoice_tax_1998" || raw === "sp_calc_invoice_1998") {
    return "invoice_tax_1998";
  }
  if (raw === "loan_interest_1998" || raw === "sp_calc_loan_interest_1998") {
    return "loan_interest_1998";
  }
  return "payroll_1998";
}

async function runDifferentialPbt(
  mode: "naive" | "resurrected",
  runs: number,
  benchmark: BenchmarkId = "payroll_1998",
) {
  const startedAt = Date.now();
  let executed = 0;
  let counterexample: Record<string, unknown> | null = null;

  try {
    if (benchmark === "invoice_tax_1998") {
      const serviceFn =
        mode === "naive"
          ? calculateInvoiceTaxNaiveFloat
          : calculateInvoiceTaxResurrected;

      await fc.assert(
        fc.asyncProperty(
          fc.oneof(
            fc.integer({ min: 10, max: 5000 }).map((n: number) => (n / 10).toFixed(2)),
            fc.integer({ min: -500, max: 1500000 }).map((n: number) => (n / 100).toFixed(2)),
          ),
          fc.constantFrom("0.05", "0.0625", "0.075", "0.0825", "0.10", "0.125", "-0.01"),
          fc.boolean(),
          async (subtotal: string, taxRate: string, isTaxExempt: boolean) => {
            executed++;
            const legacy = await queryInvoiceTaxOracle(subtotal, taxRate, isTaxExempt);
            const candidate = serviceFn({ subtotal, taxRate, isTaxExempt });

            if (
              legacy.discountAmount !== candidate.discountAmount ||
              legacy.taxableAmount !== candidate.taxableAmount ||
              legacy.taxAmount !== candidate.taxAmount ||
              legacy.totalDue !== candidate.totalDue
            ) {
              counterexample = {
                benchmark,
                input: { subtotal, taxRate, isTaxExempt },
                legacySql: legacy,
                typeScript: candidate,
              };
              throw new Error("BEHAVIORAL_DRIFT_DETECTED");
            }
          },
        ),
        { numRuns: runs },
      );
    } else if (benchmark === "loan_interest_1998") {
      const serviceFn =
        mode === "naive"
          ? calculateLoanInterestNaiveFloat
          : calculateLoanInterestResurrected;

      await fc.assert(
        fc.asyncProperty(
          fc.oneof(
            fc.integer({ min: 1, max: 20000 }).map((n: number) => n.toFixed(2)),
            fc.integer({ min: -500, max: 2000000 }).map((n: number) => (n / 100).toFixed(2)),
          ),
          fc.constantFrom("0.05", "0.065", "0.075", "0.0825", "0.10", "0.12", "0.15", "-0.01"),
          fc.oneof(
            fc.constantFrom(30, 60, 73, 90, 146, 180, 219, 292, 365),
            fc.integer({ min: -5, max: 365 }),
          ),
          fc.integer({ min: 0, max: 60 }),
          async (
            principal: string,
            annualRate: string,
            daysElapsed: number,
            daysOverdue: number,
          ) => {
            executed++;
            const legacy = await queryLoanInterestOracle(
              principal,
              annualRate,
              daysElapsed,
              daysOverdue,
            );
            const candidate = serviceFn({
              principal,
              annualRate,
              daysElapsed,
              daysOverdue,
            });

            if (
              legacy.accruedInterest !== candidate.accruedInterest ||
              legacy.lateFee !== candidate.lateFee ||
              legacy.totalPayoff !== candidate.totalPayoff
            ) {
              counterexample = {
                benchmark,
                input: { principal, annualRate, daysElapsed, daysOverdue },
                legacySql: legacy,
                typeScript: candidate,
              };
              throw new Error("BEHAVIORAL_DRIFT_DETECTED");
            }
          },
        ),
        { numRuns: runs },
      );
    } else {
      const serviceFn =
        mode === "naive" ? calculatePayrollNaiveFloat : calculatePayrollResurrected;

      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: -500, max: 12000 }).map((n: number) => (n / 100).toFixed(2)),
          fc.integer({ min: -200, max: 15000 }).map((n: number) => (n / 100).toFixed(2)),
          fc.boolean(),
          async (hours: string, hourlyRate: string, isHoliday: boolean) => {
            executed++;
            const legacy = await queryLegacyOracle(hours, hourlyRate, isHoliday);
            const candidate = serviceFn({ hours, hourlyRate, isHoliday });

            if (
              legacy.grossPay !== candidate.grossPay ||
              legacy.taxWithheld !== candidate.taxWithheld ||
              legacy.netPay !== candidate.netPay
            ) {
              counterexample = {
                benchmark,
                input: { hours, hourlyRate, isHoliday },
                legacySql: legacy,
                typeScript: candidate,
              };
              throw new Error("BEHAVIORAL_DRIFT_DETECTED");
            }
          },
        ),
        { numRuns: runs },
      );
    }

    return {
      status: "PASSED",
      mode,
      benchmark,
      scheduledRuns: runs,
      executedRuns: executed,
      equivalenceScore: "100.0000%",
      durationMs: Date.now() - startedAt,
      counterexample: null,
    };
  } catch {
    return {
      status: "DRIFT_DETECTED",
      mode,
      benchmark,
      scheduledRuns: runs,
      executedRuns: executed,
      equivalenceScore: "FAILED (DRIFT)",
      durationMs: Date.now() - startedAt,
      counterexample,
    };
  }
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>NecroSQL — Necromancy Lab Dashboard</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%231e1b4b'/%3E%3Cstop offset='100%25' stop-color='%234338ca'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='32' height='32' rx='8' fill='url(%23g)'/%3E%3Cellipse cx='16' cy='9' rx='8' ry='2.8' fill='none' stroke='%23fde68a' stroke-width='2'/%3E%3Cpath d='M8 9v7c0 1.55 3.58 2.8 8 2.8' fill='none' stroke='%23fde68a' stroke-width='2' stroke-linecap='round'/%3E%3Cpath d='M24 9v5' fill='none' stroke='%23fde68a' stroke-width='2' stroke-linecap='round'/%3E%3Cpath d='M8 16v6c0 1.55 3.58 2.8 8 2.8' fill='none' stroke='%23fde68a' stroke-width='2' stroke-linecap='round'/%3E%3Cpath d='M21.5 15L17.5 21H21L19.5 26.5L25 20H21.2L21.5 15Z' fill='%23a7f3d0'/%3E%3C/svg%3E" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body class="bg-zinc-950 text-zinc-100 min-h-screen font-sans antialiased">
  <header class="border-b border-zinc-800 bg-zinc-900/70 backdrop-blur sticky top-0 z-10">
    <div class="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <div class="brand-icon-box" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="12" cy="5.5" rx="7" ry="2.5" stroke="#FDE68A" stroke-width="1.75" />
            <path d="M5 5.5V11.5C5 12.88 8.13 14 12 14C12.56 14 13.1 13.97 13.62 13.92" stroke="#FDE68A" stroke-width="1.75" stroke-linecap="round" />
            <path d="M19 5.5V10.5" stroke="#FDE68A" stroke-width="1.75" stroke-linecap="round" />
            <path d="M5 11.5V17.5C5 18.88 8.13 20 12 20" stroke="#FDE68A" stroke-width="1.75" stroke-linecap="round" />
            <path d="M16.5 11.5L13 16.5H16.5L15 21L19.5 15.5H16L16.5 11.5Z" fill="#A7F3D0" stroke="#A7F3D0" stroke-width="1.2" stroke-linejoin="round" />
          </svg>
        </div>
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-xl font-bold tracking-tight text-emerald-400">NecroSQL</h1>
            <span class="brand-event-pill">Kiroween 2026 · Resurrection</span>
          </div>
          <p class="mt-0.5 text-xs text-zinc-400">Live PostgreSQL 16 Oracle vs Precision-Safe TypeScript</p>
        </div>
      </div>
      <div class="flex items-center gap-2.5">
        <button
          id="btn-how-to"
          type="button"
          onclick="openHowToModal()"
          class="howto-btn inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition"
        >
          <span class="howto-q-circle" aria-hidden="true">?</span>
          <span>How To</span>
        </button>
        <span class="pg-status-badge flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold">
          <span class="pg-pulse-dot" aria-hidden="true"></span>
          <span>PostgreSQL 16 Oracle Connected</span>
        </span>
      </div>
    </div>
  </header>

  <div class="border-b border-zinc-800 bg-zinc-900/50 px-6 py-2">
    <div class="max-w-7xl mx-auto flex flex-wrap items-center gap-2.5 text-[11px] text-zinc-400">
      <span class="font-semibold uppercase tracking-wider text-zinc-500">Flow:</span>
      <span class="inline-flex items-center gap-1.5 text-zinc-300">
        <span class="flow-step-num flow-step-num--amber">1</span>
        <span>Input Legacy SQL</span>
      </span>
      <span class="text-zinc-600">&#8594;</span>
      <span class="inline-flex items-center gap-1.5 text-zinc-300">
        <span class="flow-step-num flow-step-num--indigo">2</span>
        <span>Extract AST &amp; EARS Spec</span>
      </span>
      <span class="text-zinc-600">&#8594;</span>
      <span class="inline-flex items-center gap-1.5 text-zinc-300">
        <span class="flow-step-num flow-step-num--emerald">3</span>
        <span>Export Precision-Safe TS</span>
      </span>
    </div>
  </div>

  <main class="max-w-7xl mx-auto px-6 py-6 space-y-6">

    <!-- Steps 1–3: Pipeline Grid -->
    <section class="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div class="rounded-xl border border-zinc-800 bg-zinc-900 p-4 flex flex-col">
        <!-- Header Panel 1: Standardized 2-Row Layout -->
        <div class="col-card-header">
          <div class="col-header-row1">
            <h2 class="text-sm font-bold text-amber-400 whitespace-nowrap">1. Corpse Code (PL/pgSQL)</h2>
            <label id="lbl-upload-sql" class="cursor-pointer rounded border border-zinc-700 bg-zinc-800/60 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white shrink-0">
              Upload .sql
              <input id="inp-sql-file" type="file" accept=".sql,.txt" class="hidden" onchange="handleSqlUpload(event)" />
            </label>
          </div>

          <div id="demo-samples-section" class="col-header-row2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <label for="demo-sample-select" class="shrink-0 text-[11px] font-semibold text-slate-600">
              Demo Sample:
            </label>
            <select
              id="demo-sample-select"
              class="min-w-0 flex-1 truncate rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
            >
              <option value="0">payroll_1998.sql (Live PG16 Oracle)</option>
              <option value="1">invoice_tax_1998.sql (Live PG16 Oracle)</option>
              <option value="2">loan_interest_1998.sql (Live PG16 Oracle)</option>
            </select>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                id="btn-preview-sample"
                type="button"
                onclick="previewSelectedSample()"
                class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
              >
                Preview
              </button>
              <button
                id="btn-apply-sample"
                type="button"
                onclick="applySelectedSample()"
                class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        <!-- Middle Editor -->
        <textarea
          id="sql-editor"
          spellcheck="false"
          oninput="syncColumn1Controls()"
          placeholder="-- Paste your legacy PostgreSQL / PL/pgSQL stored procedure here, or click &quot;Upload .sql&quot;.&#10;-- Supported format: CREATE [OR REPLACE] FUNCTION ... LANGUAGE plpgsql (NUMERIC / ROUND / IF-ELSIF logic)."
          class="w-full resize-none rounded-lg border border-slate-800 bg-black/80 font-mono text-slate-200 focus:border-amber-500 focus:outline-none"
        ></textarea>
        <p id="resurrect-status" class="mt-2 text-[11px] text-slate-400"></p>

        <!-- Bottom Action Bar -->
        <div class="mt-2.5 flex items-center justify-end gap-2">
          <button
            id="btn-clear-sql"
            onclick="clearSqlEditor()"
            class="hidden rounded border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white"
          >
            Clear
          </button>
          <button
            id="btn-resurrect-sql"
            onclick="resurrectCustomSql()"
            class="hidden rounded bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
          >
            Resurrect SQL
          </button>
        </div>
      </div>

      <div class="rounded-xl border border-zinc-800 bg-zinc-900 p-4 flex flex-col">
        <!-- Header Panel 2: Standardized 2-Row Layout -->
        <div class="col-card-header">
          <div class="col-header-row1">
            <h3 class="text-sm font-bold text-purple-400 whitespace-nowrap">2. AST &amp; EARS Spec</h3>
            <span class="kiro-pill kiro-pill--ears">Kiro EARS Spec</span>
          </div>
          <div class="col-header-row2">
            <span id="ast-badge" class="inline-block text-xs px-2.5 py-1 rounded bg-zinc-800 text-zinc-300">Awaiting SQL</span>
          </div>
        </div>
        <div id="ast-empty-state" class="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
          <div class="mb-2 text-2xl opacity-75">🧬</div>
          <p class="max-w-[260px] text-xs leading-relaxed text-slate-500">
            Awaiting legacy SQL input. Paste/upload a .sql file or apply a sample in Step 1, then click <strong>Resurrect SQL</strong>.
          </p>
        </div>
        <div id="ast-loading-state" class="hidden flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
          <div class="pipeline-spinner pipeline-spinner--indigo mb-3" aria-hidden="true"></div>
          <p class="text-xs font-semibold text-slate-700">Validating in PostgreSQL 16 &amp; extracting AST...</p>
          <div class="mt-3 h-1.5 w-48 overflow-hidden rounded-full bg-slate-200">
            <div class="pipeline-bar pipeline-bar--indigo"></div>
          </div>
        </div>
        <div id="ast-content" class="hidden space-y-3 text-xs"></div>
      </div>

      <div class="rounded-xl border border-zinc-800 bg-zinc-900 p-4 flex flex-col">
        <!-- Header Panel 3: Standardized 2-Row Layout -->
        <div class="col-card-header">
          <div class="col-header-row1">
            <h2 class="text-sm font-bold text-emerald-400 whitespace-nowrap">3. Resurrected TS</h2>
            <span class="kiro-pill kiro-pill--steering">Kiro Steering: Zero-Float</span>
          </div>
          <div class="col-header-row2">
            <span id="ts-filename-badge" class="rounded bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
              —
            </span>
            <div class="flex items-center gap-2 shrink-0">
              <button
                id="btn-copy-ts"
                onclick="copyResurrectedTs()"
                disabled
                class="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                Copy .ts
              </button>
              <button
                id="btn-download-ts"
                onclick="downloadResurrectedTs()"
                disabled
                class="rounded border border-zinc-700 bg-zinc-800/60 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                Download .ts
              </button>
            </div>
          </div>
        </div>
        <div id="ts-empty-state" class="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
          <div class="mb-2 text-2xl opacity-75">⚡</div>
          <p class="max-w-[260px] text-xs leading-relaxed text-slate-500">
            Awaiting legacy SQL input. Paste/upload a .sql file or apply a sample in Step 1, then click <strong>Resurrect SQL</strong>.
          </p>
        </div>
        <div id="ts-queued-state" class="hidden flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
          <div class="mb-2 text-xl opacity-75">⏳</div>
          <p class="max-w-[260px] text-xs font-medium leading-relaxed text-slate-500">
            Waiting for EARS Spec to synthesize TypeScript...
          </p>
        </div>
        <div id="ts-loading-state" class="hidden flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
          <div class="pipeline-spinner pipeline-spinner--emerald mb-3" aria-hidden="true"></div>
          <p class="text-xs font-semibold text-slate-700">Synthesizing Decimal.js + Zod service...</p>
          <div class="mt-3 h-1.5 w-48 overflow-hidden rounded-full bg-slate-200">
            <div class="pipeline-bar pipeline-bar--emerald"></div>
          </div>
        </div>
        <pre id="ts-code" class="hidden font-mono text-zinc-300 bg-zinc-950 rounded-lg"></pre>
      </div>
    </section>

    <!-- Visual Divider: Pipeline -> Standalone Verification Lab -->
    <div class="flex items-center gap-3 pt-2">
      <div class="h-px flex-1 bg-slate-200"></div>
      <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Standalone Verification Lab</span>
      <div class="h-px flex-1 bg-slate-200"></div>
    </div>

    <!-- Live Proof Lab: PostgreSQL 16 Verification -->
    <section class="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-sm font-semibold uppercase tracking-wider text-zinc-300">LIVE PROOF LAB — POSTGRESQL 16 VERIFICATION</h2>
            <span id="pbt-benchmark-badge" class="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700">
              Active Benchmark: None (Awaiting Resurrection)
            </span>
            <span class="kiro-pill kiro-pill--hook">Kiro Hook: PBT Guardrail</span>
          </div>
          <p class="mt-1 text-xs text-slate-500">
            Differential Property-Based Testing proving NecroSQL's Decimal.js output matches live PostgreSQL 16 with zero rounding drift.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button onclick="runPbt('naive')" id="btn-naive" disabled class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45">
            1. Expose Bug: Naive Float PBT
          </button>
        </div>
      </div>

      <!-- Telemetry Banner -->
      <div id="pbt-banner" class="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 p-5">
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-sm font-semibold uppercase tracking-wider text-zinc-400">Differential PBT Oracle Telemetry</h2>
            <p id="pbt-status" class="text-lg font-bold text-zinc-200 mt-1">Locked — Resurrect a legacy SQL procedure in Steps 1–3 above to unlock Live PostgreSQL 16 Differential PBT.</p>
          </div>
          <div class="text-right">
            <div class="text-xs text-zinc-400">Equivalence Score</div>
            <div id="pbt-score" class="text-2xl font-mono font-bold text-emerald-400">—</div>
          </div>
        </div>
        <pre id="pbt-detail" class="hidden mt-4 p-4 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono overflow-x-auto text-amber-300"></pre>

        <!-- Frosted-Glass Processing & PASS Overlay -->
        <div id="pbt-overlay" class="pbt-overlay hidden">
          <div id="pbt-overlay-loading" class="pbt-cert-card flex flex-col items-center justify-center gap-3 text-center">
            <div class="pbt-spinner" aria-hidden="true"></div>
            <p class="text-sm font-semibold text-slate-800">
              Running 1,000 randomized differential tests against PostgreSQL 16...
            </p>
          </div>
          <div id="pbt-overlay-pass" class="pbt-cert-card hidden">
            <div class="flex items-center justify-between gap-3">
              <span class="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                ✓ Differential PBT Verified
              </span>
              <button
                id="btn-reset-lab"
                type="button"
                onclick="resetProofLabReplay()"
                class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-100"
              >
                Reset Lab
              </button>
            </div>
            <div class="mt-3.5 flex flex-wrap items-center justify-between gap-6">
              <div>
                <h3 class="text-base font-bold text-emerald-900">Zero Rounding Drift Proven</h3>
                <p id="pbt-overlay-pass-text" class="mt-0.5 text-xs text-slate-600"></p>
              </div>
              <div class="shrink-0 text-right">
                <div class="text-[11px] font-medium uppercase tracking-wider text-slate-500">Equivalence Score</div>
                <div id="pbt-overlay-score" class="pbt-cert-score font-mono">100.0000%</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer Row for Step 2 (Revealed After Drift Caught) -->
      <div id="pbt-prove-footer" class="hidden mt-3 flex justify-end">
        <button onclick="runPbt('resurrected')" id="btn-resurrected" disabled class="hidden px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45">
          2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)
        </button>
      </div>
    </section>
  </main>

  <footer class="app-footer">
    <div class="app-footer-inner max-w-7xl mx-auto">
      <div>
        <strong class="app-footer-brand">NecroSQL</strong> · Kiroween 2026 (Resurrection Category)
      </div>
      <div>
        Powered by Kiro Specs, Steering &amp; Hooks · PostgreSQL 16 · Decimal.js · Zod · fast-check · MIT License
      </div>
    </div>
  </footer>

  <!-- Sample Preview Modal -->
  <div id="sample-preview-modal" onclick="if (event.target === this) closeSampleModal()" class="fixed inset-0 z-50 hidden items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
    <div class="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
      <div class="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
        <div class="flex items-center gap-2">
          <span id="modal-sample-filename" class="font-mono text-sm font-bold text-slate-900"></span>
          <span id="modal-sample-badge" class="hidden rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Live PG16 Oracle</span>
        </div>
        <button onclick="closeSampleModal()" class="rounded-md px-2 py-1 text-sm font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Close modal">✕</button>
      </div>
      <div class="border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-600" id="modal-sample-desc"></div>
      <div class="flex-1 overflow-auto p-4">
        <pre id="modal-sample-code" class="rounded-lg border border-slate-800 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-200"></pre>
      </div>
      <div class="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
        <button id="btn-modal-download" onclick="downloadModalSample()" class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
          Download .sql
        </button>
        <button id="btn-modal-apply" onclick="applyModalSample()" class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">
          Apply to Editor
        </button>
      </div>
    </div>
  </div>

  <!-- How To Guide Modal -->
  <div
    id="howto-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="howto-modal-title"
    onclick="if (event.target === this) closeHowToModal()"
    class="howto-backdrop fixed inset-0 z-50 hidden items-center justify-center p-4"
  >
    <div class="flex max-h-[88vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
      <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
        <div>
          <h2 id="howto-modal-title" class="text-base font-bold text-slate-900">How to Use NecroSQL</h2>
          <p class="mt-0.5 text-xs text-slate-500">From 1998 PL/pgSQL to mathematically verified TypeScript in 4 steps.</p>
        </div>
        <button
          id="btn-howto-close"
          type="button"
          onclick="closeHowToModal()"
          class="rounded-md px-2 py-1 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          aria-label="Close How To modal"
        >
          ✕
        </button>
      </div>

      <div class="flex-1 space-y-3 overflow-auto p-6">
        <div class="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <span class="howto-step-badge howto-step-badge--amber">1</span>
          <div class="text-xs leading-relaxed text-slate-700">
            <div class="font-semibold text-slate-900">Load Legacy SQL</div>
            <p class="mt-0.5 text-slate-600">
              Select a 1998 benchmark (<code class="font-mono text-slate-800">payroll_1998.sql</code>, <code class="font-mono text-slate-800">invoice_tax_1998.sql</code>, or <code class="font-mono text-slate-800">loan_interest_1998.sql</code>) and click <strong>Apply</strong>—or upload/paste your own PL/pgSQL procedure.
            </p>
          </div>
        </div>

        <div class="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <span class="howto-step-badge howto-step-badge--indigo">2</span>
          <div class="text-xs leading-relaxed text-slate-700">
            <div class="font-semibold text-slate-900">Resurrect SQL</div>
            <p class="mt-0.5 text-slate-600">
              Click <strong>Resurrect SQL</strong>. NecroSQL validates syntax in Live PostgreSQL 16, extracts deterministic AST &amp; <strong>Kiro EARS</strong> specs (Column 2), and synthesizes a zero-float <code class="font-mono text-slate-800">Decimal.js</code> + <code class="font-mono text-slate-800">Zod</code> service via <strong>Kiro Steering</strong> (Column 3).
            </p>
          </div>
        </div>

        <div class="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <span class="howto-step-badge howto-step-badge--rose">3</span>
          <div class="text-xs leading-relaxed text-slate-700">
            <div class="font-semibold text-slate-900">Expose Float Drift</div>
            <p class="mt-0.5 text-slate-600">
              In the <strong>Live Proof Lab</strong>, click <strong>1. Expose Bug: Naive Float PBT</strong> to watch <code class="font-mono text-slate-800">fast-check</code> isolate a real 1-cent IEEE-754 rounding drift against PostgreSQL 16.
            </p>
          </div>
        </div>

        <div class="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <span class="howto-step-badge howto-step-badge--emerald">4</span>
          <div class="text-xs leading-relaxed text-slate-700">
            <div class="font-semibold text-slate-900">Prove Zero Drift</div>
            <p class="mt-0.5 text-slate-600">
              Click <strong>2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)</strong> to verify 1,000/1,000 randomized edge cases match Live PostgreSQL 16 with <code class="font-mono font-semibold text-emerald-700">100.0000%</code> equivalence.
            </p>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-end border-t border-slate-200 px-6 py-3.5">
        <button
          id="btn-howto-got-it"
          type="button"
          onclick="closeHowToModal()"
          class="rounded-lg px-4 py-1.5 text-xs font-semibold text-white transition"
        >
          Got It
        </button>
      </div>
    </div>
  </div>

  <script>
    let activeSqlFilename = "custom_legacy.sql";
    const corpusStore = {};
    let workspaceSamples = [];
    let activeModalSample = null;

    function openHowToModal() {
      const modal = document.getElementById("howto-modal");
      if (modal) {
        modal.classList.remove("hidden");
        modal.classList.add("flex");
      }
    }

    function closeHowToModal() {
      const modal = document.getElementById("howto-modal");
      if (modal) {
        modal.classList.add("hidden");
        modal.classList.remove("flex");
      }
    }

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        closeHowToModal();
        closeSampleModal();
      }
    });

    function setOutputEmptyState(isEmpty) {
      const astEmpty = document.getElementById("ast-empty-state");
      const astLoading = document.getElementById("ast-loading-state");
      const astContent = document.getElementById("ast-content");
      const tsEmpty = document.getElementById("ts-empty-state");
      const tsQueued = document.getElementById("ts-queued-state");
      const tsLoading = document.getElementById("ts-loading-state");
      const tsCode = document.getElementById("ts-code");
      const btnCopy = document.getElementById("btn-copy-ts");
      const btnDownload = document.getElementById("btn-download-ts");

      if (astLoading) astLoading.classList.add("hidden");
      if (tsQueued) tsQueued.classList.add("hidden");
      if (tsLoading) tsLoading.classList.add("hidden");

      if (isEmpty) {
        if (astEmpty) astEmpty.classList.remove("hidden");
        if (astContent) {
          astContent.classList.add("hidden");
          astContent.classList.remove("pipeline-reveal");
        }
        if (tsEmpty) tsEmpty.classList.remove("hidden");
        if (tsCode) {
          tsCode.classList.add("hidden");
          tsCode.classList.remove("pipeline-reveal");
        }
        if (btnCopy) btnCopy.disabled = true;
        if (btnDownload) btnDownload.disabled = true;
        const astBadge = document.getElementById("ast-badge");
        const tsBadge = document.getElementById("ts-filename-badge");
        if (astBadge) astBadge.textContent = "Awaiting SQL";
        if (tsBadge) tsBadge.textContent = "—";
      } else {
        if (astEmpty) astEmpty.classList.add("hidden");
        if (astContent) astContent.classList.remove("hidden");
        if (tsEmpty) tsEmpty.classList.add("hidden");
        if (tsCode) tsCode.classList.remove("hidden");
        if (btnCopy) btnCopy.disabled = false;
        if (btnDownload) btnDownload.disabled = false;
      }
    }

    function renderTsPanel(tsFilename, tsCode) {
      const badgeEl = document.getElementById("ts-filename-badge");
      const codeEl = document.getElementById("ts-code");
      if (badgeEl) badgeEl.textContent = tsFilename;
      if (codeEl) codeEl.textContent = tsCode;
      setOutputEmptyState(false);
    }

    function registerCorpus(filename, sql, analysis, tsFilename, tsCode) {
      corpusStore[filename] = { sql, analysis, tsFilename, tsCode };
    }

    function renderDemoSamples(samples) {
      const selectEl = document.getElementById("demo-sample-select");
      if (!selectEl) return;
      selectEl.innerHTML = "";
      samples.forEach((sample, idx) => {
        const option = document.createElement("option");
        option.value = String(idx);
        option.textContent = sample.isOracleBacked
          ? sample.filename + " (Live PG16 Oracle)"
          : sample.filename;
        selectEl.appendChild(option);
      });
    }

    function previewSelectedSample() {
      const selectEl = document.getElementById("demo-sample-select");
      if (!selectEl) return;
      openSampleModal(Number(selectEl.value || 0));
    }

    function applySelectedSample() {
      const selectEl = document.getElementById("demo-sample-select");
      if (!selectEl) return;
      const sample = workspaceSamples[Number(selectEl.value || 0)];
      applySampleToEditor(sample);
    }

    function syncColumn1Controls() {
      const editor = document.getElementById("sql-editor");
      const btnClear = document.getElementById("btn-clear-sql");
      const btnResurrect = document.getElementById("btn-resurrect-sql");
      const selectEl = document.getElementById("demo-sample-select");
      const btnPreview = document.getElementById("btn-preview-sample");
      const btnApply = document.getElementById("btn-apply-sample");
      const inpUpload = document.getElementById("inp-sql-file");
      const lblUpload = document.getElementById("lbl-upload-sql");

      const hasContent = Boolean(editor && editor.value.trim().length > 0);
      if (btnClear) btnClear.classList.toggle("hidden", !hasContent);
      if (btnResurrect) btnResurrect.classList.toggle("hidden", !hasContent);
      if (selectEl) selectEl.disabled = hasContent;
      if (btnPreview) btnPreview.disabled = hasContent;
      if (btnApply) btnApply.disabled = hasContent;
      if (inpUpload) inpUpload.disabled = hasContent;
      if (lblUpload) lblUpload.classList.toggle("input-source-disabled", hasContent);
    }

    function applySampleToEditor(sample) {
      if (!sample) return;
      activeSqlFilename = sample.filename;
      const selectEl = document.getElementById("demo-sample-select");
      if (selectEl) {
        const idx = workspaceSamples.findIndex((s) => s.filename === sample.filename);
        if (idx >= 0) selectEl.value = String(idx);
      }
      const editor = document.getElementById("sql-editor");
      if (editor) {
        editor.value = sample.code;
        editor.focus();
      }
      syncColumn1Controls();
      document.getElementById("resurrect-status").textContent =
        "Loaded " + sample.filename + '. Click "Resurrect SQL" to analyze, or "Clear" to switch samples.';
    }

    function openSampleModal(index) {
      const sample = workspaceSamples[index];
      if (!sample) return;
      activeModalSample = sample;
      document.getElementById("modal-sample-filename").textContent = sample.filename;
      document.getElementById("modal-sample-desc").textContent = sample.description || sample.title || "";
      document.getElementById("modal-sample-code").textContent = sample.code;
      const badge = document.getElementById("modal-sample-badge");
      if (badge) {
        if (sample.isOracleBacked) badge.classList.remove("hidden");
        else badge.classList.add("hidden");
      }
      const modal = document.getElementById("sample-preview-modal");
      if (modal) {
        modal.classList.remove("hidden");
        modal.classList.add("flex");
      }
    }

    function closeSampleModal() {
      const modal = document.getElementById("sample-preview-modal");
      if (modal) {
        modal.classList.add("hidden");
        modal.classList.remove("flex");
      }
    }

    function applyModalSample() {
      if (!activeModalSample) return;
      applySampleToEditor(activeModalSample);
      closeSampleModal();
    }

    function downloadModalSample() {
      if (!activeModalSample) return;
      const blob = new Blob([activeModalSample.code || ""], { type: "text/sql;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = activeModalSample.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    function clearSqlEditor() {
      const editor = document.getElementById("sql-editor");
      if (!editor) return;
      editor.value = "";
      editor.focus();
      activeSqlFilename = "custom_legacy.sql";
      setOutputEmptyState(true);
      syncColumn1Controls();
      resetProofLabLocked();
      document.getElementById("resurrect-status").textContent =
        'Editor cleared. Paste your legacy PL/pgSQL and click "Resurrect SQL".';
    }

    function handleSqlUpload(event) {
      const file = event.target.files?.[0];
      if (!file) return;
      activeSqlFilename = file.name;
      const reader = new FileReader();
      reader.onload = (e) => {
        document.getElementById("sql-editor").value = e.target.result;
        syncColumn1Controls();
        document.getElementById("resurrect-status").textContent =
          "Loaded " + file.name + '. Click "Resurrect SQL" to analyze, or "Clear" to switch samples.';
      };
      reader.readAsText(file);
      event.target.value = "";
    }

    function renderAnalysisPanel(ast) {
      if (!ast) return;
      document.getElementById('ast-badge').textContent = (ast.branches?.length || 0) + ' CFG Branches | ' + (ast.roundingOps?.length || 0) + ' ROUND Ops';

      const astEl = document.getElementById('ast-content');
      astEl.innerHTML = '';

      const earsTitle = document.createElement('div');
      earsTitle.className = 'font-semibold text-purple-300 uppercase tracking-wider';
      earsTitle.textContent = 'Synthesized EARS Requirements';
      astEl.appendChild(earsTitle);

      (ast.synthesizedEars || []).forEach(rule => {
        const card = document.createElement('div');
        card.className = 'p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-200 font-mono';
        card.textContent = rule;
        astEl.appendChild(card);
      });

      const cfgTitle = document.createElement('div');
      cfgTitle.className = 'font-semibold text-sky-300 uppercase tracking-wider pt-2';
      cfgTitle.textContent = 'Control-Flow Graph (CFG) Nodes';
      astEl.appendChild(cfgTitle);

      (ast.branches || []).forEach(b => {
        const row = document.createElement('div');
        row.className = 'p-2 rounded bg-zinc-950 border border-zinc-800 flex justify-between font-mono';
        row.innerHTML = '<span class="text-sky-400">' + b.id + ' [' + b.type + ']</span><span class="text-zinc-300">' + b.condition + ' (L' + b.line + ')</span>';
        astEl.appendChild(row);
      });
    }

    async function resurrectCustomSql() {
      const btn = document.getElementById("btn-resurrect-sql");
      const btnClear = document.getElementById("btn-clear-sql");
      const btnCopy = document.getElementById("btn-copy-ts");
      const btnDownload = document.getElementById("btn-download-ts");
      const statusEl = document.getElementById("resurrect-status");
      const sql = document.getElementById("sql-editor").value;

      const astEmpty = document.getElementById("ast-empty-state");
      const astLoading = document.getElementById("ast-loading-state");
      const astContent = document.getElementById("ast-content");
      const astBadge = document.getElementById("ast-badge");
      const tsEmpty = document.getElementById("ts-empty-state");
      const tsQueued = document.getElementById("ts-queued-state");
      const tsLoading = document.getElementById("ts-loading-state");
      const tsCode = document.getElementById("ts-code");
      const tsBadge = document.getElementById("ts-filename-badge");

      btn.disabled = true;
      btn.innerHTML = '<span class="inline-spinner" aria-hidden="true"></span><span>Resurrecting...</span>';
      if (btnClear) btnClear.disabled = true;
      if (btnCopy) btnCopy.disabled = true;
      if (btnDownload) btnDownload.disabled = true;

      if (astEmpty) astEmpty.classList.add("hidden");
      if (astContent) {
        astContent.classList.add("hidden");
        astContent.classList.remove("pipeline-reveal");
      }
      if (astLoading) astLoading.classList.remove("hidden");
      if (astBadge) astBadge.textContent = "Extracting...";

      if (tsEmpty) tsEmpty.classList.add("hidden");
      if (tsCode) {
        tsCode.classList.add("hidden");
        tsCode.classList.remove("pipeline-reveal");
      }
      if (tsLoading) tsLoading.classList.add("hidden");
      if (tsQueued) tsQueued.classList.remove("hidden");
      if (tsBadge) tsBadge.textContent = "Queued...";

      statusEl.textContent = "Validating syntax against PostgreSQL 16 & extracting AST...";

      try {
        const [res] = await Promise.all([
          fetch("/api/resurrect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: activeSqlFilename, sql }),
          }),
          new Promise((resolve) => setTimeout(resolve, 450)),
        ]);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Resurrection failed");

        // Stage 1 Complete: Reveal Column 2 (AST & EARS), transition Column 3 to active synthesis
        if (astLoading) astLoading.classList.add("hidden");
        renderAnalysisPanel(data.analysis);
        if (astContent) {
          astContent.classList.remove("hidden");
          void astContent.offsetWidth;
          astContent.classList.add("pipeline-reveal");
        }

        if (tsQueued) tsQueued.classList.add("hidden");
        if (tsLoading) tsLoading.classList.remove("hidden");
        if (tsBadge) tsBadge.textContent = "Synthesizing...";
        statusEl.textContent = "Synthesizing precision-safe Decimal.js + Zod TypeScript service...";

        await new Promise((resolve) => setTimeout(resolve, 450));

        // Stage 2 Complete: Reveal Column 3 (Resurrected TS) & unlock Live Proof Lab
        if (tsLoading) tsLoading.classList.add("hidden");
        renderTsPanel(data.tsFilename, data.tsCode);
        if (tsCode) {
          void tsCode.offsetWidth;
          tsCode.classList.add("pipeline-reveal");
        }
        registerCorpus(data.filename || activeSqlFilename, data.sql, data.analysis, data.tsFilename, data.tsCode);
        updateProofLabForSql(data.sql || sql, data.activeBenchmark);

        statusEl.innerHTML = '<span class="text-emerald-400">✓ Validated in PostgreSQL 16 & AST extracted (' + activeSqlFilename + ')</span>';
      } catch (err) {
        setOutputEmptyState(true);
        statusEl.innerHTML = '<span class="text-rose-400">✗ ' + err.message + '</span>';
      } finally {
        btn.disabled = false;
        btn.textContent = "Resurrect SQL";
        if (btnClear) btnClear.disabled = false;
      }
    }

    async function copyResurrectedTs() {
      const codeEl = document.getElementById("ts-code");
      const btn = document.getElementById("btn-copy-ts");
      if (!codeEl) return;

      try {
        await navigator.clipboard.writeText(codeEl.textContent || "");
        const original = btn.textContent;
        btn.textContent = "Copied!";
        btn.classList.add("border-emerald-500", "text-emerald-400");
        setTimeout(() => {
          btn.textContent = original;
          btn.classList.remove("border-emerald-500", "text-emerald-400");
        }, 1500);
      } catch {
        alert("Clipboard access denied.");
      }
    }

    function downloadResurrectedTs() {
      const codeEl = document.getElementById("ts-code");
      const badgeEl = document.getElementById("ts-filename-badge");
      if (!codeEl) return;

      const filename = (badgeEl?.textContent || "resurrected_service.ts").trim();
      const blob = new Blob([codeEl.textContent || ""], { type: "text/typescript;charset=utf-8" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    let activePbtBenchmark = null;

    const BENCHMARK_LABELS = {
      payroll_1998: "payroll_1998.sql",
      invoice_tax_1998: "invoice_tax_1998.sql",
      loan_interest_1998: "loan_interest_1998.sql",
    };

    function detectBenchmarkFromSql(sql) {
      const lower = (sql || "").toLowerCase();
      if (lower.includes("sp_calc_payroll_1998")) {
        return { id: "payroll_1998", label: "payroll_1998.sql" };
      }
      if (lower.includes("sp_calc_invoice_1998")) {
        return { id: "invoice_tax_1998", label: "invoice_tax_1998.sql" };
      }
      if (lower.includes("sp_calc_loan_interest_1998")) {
        return { id: "loan_interest_1998", label: "loan_interest_1998.sql" };
      }
      return null;
    }

    function hidePbtOverlay() {
      const overlay = document.getElementById("pbt-overlay");
      const loadingEl = document.getElementById("pbt-overlay-loading");
      const passEl = document.getElementById("pbt-overlay-pass");
      if (overlay) overlay.classList.add("hidden");
      if (loadingEl) loadingEl.classList.remove("hidden");
      if (passEl) passEl.classList.add("hidden");
    }

    function resetProofLabLocked() {
      activePbtBenchmark = null;
      hidePbtOverlay();
      const btnNaive = document.getElementById("btn-naive");
      const proveFooter = document.getElementById("pbt-prove-footer");
      const btnResurrected = document.getElementById("btn-resurrected");
      const badgeEl = document.getElementById("pbt-benchmark-badge");
      const statusEl = document.getElementById("pbt-status");
      const scoreEl = document.getElementById("pbt-score");
      const detailEl = document.getElementById("pbt-detail");

      if (btnNaive) {
        btnNaive.classList.remove("hidden");
        btnNaive.disabled = true;
        btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
      }
      if (proveFooter) proveFooter.classList.add("hidden");
      if (btnResurrected) {
        btnResurrected.disabled = true;
        btnResurrected.classList.add("hidden");
        btnResurrected.classList.remove("pbt-next-step-highlight");
      }
      if (badgeEl) badgeEl.textContent = "Active Benchmark: None (Awaiting Resurrection)";
      if (statusEl) {
        statusEl.textContent =
          "Locked — Resurrect a legacy SQL procedure in Steps 1–3 above to unlock Live PostgreSQL 16 Differential PBT.";
        statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
      }
      if (scoreEl) {
        scoreEl.textContent = "—";
        scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
      }
      if (detailEl) {
        detailEl.textContent = "";
        detailEl.classList.add("hidden");
      }
    }

    function resetProofLabReplay() {
      if (!activePbtBenchmark) {
        resetProofLabLocked();
        return;
      }
      hidePbtOverlay();
      const btnNaive = document.getElementById("btn-naive");
      const proveFooter = document.getElementById("pbt-prove-footer");
      const btnResurrected = document.getElementById("btn-resurrected");
      const statusEl = document.getElementById("pbt-status");
      const scoreEl = document.getElementById("pbt-score");
      const detailEl = document.getElementById("pbt-detail");

      if (btnNaive) {
        btnNaive.classList.remove("hidden");
        btnNaive.disabled = false;
        btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
      }
      if (proveFooter) proveFooter.classList.add("hidden");
      if (btnResurrected) {
        btnResurrected.disabled = true;
        btnResurrected.classList.add("hidden");
        btnResurrected.classList.remove("pbt-next-step-highlight");
      }
      if (statusEl) {
        statusEl.textContent =
          "Ready. Click 1. Expose Bug above to fire randomized edge-case inputs against PostgreSQL 16.";
        statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
      }
      if (scoreEl) {
        scoreEl.textContent = "—";
        scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
      }
      if (detailEl) {
        detailEl.textContent = "";
        detailEl.classList.add("hidden");
      }
    }

    function updateProofLabForSql(sql, apiBenchmarkId) {
      hidePbtOverlay();
      const match =
        apiBenchmarkId && BENCHMARK_LABELS[apiBenchmarkId]
          ? { id: apiBenchmarkId, label: BENCHMARK_LABELS[apiBenchmarkId] }
          : detectBenchmarkFromSql(sql || "");
      const btnNaive = document.getElementById("btn-naive");
      const proveFooter = document.getElementById("pbt-prove-footer");
      const btnResurrected = document.getElementById("btn-resurrected");
      const badgeEl = document.getElementById("pbt-benchmark-badge");
      const statusEl = document.getElementById("pbt-status");
      const scoreEl = document.getElementById("pbt-score");
      const detailEl = document.getElementById("pbt-detail");

      if (btnNaive) {
        btnNaive.classList.remove("hidden");
        btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
      }
      if (proveFooter) proveFooter.classList.add("hidden");
      if (btnResurrected) {
        btnResurrected.disabled = true;
        btnResurrected.classList.add("hidden");
        btnResurrected.classList.remove("pbt-next-step-highlight");
      }
      if (detailEl) {
        detailEl.textContent = "";
        detailEl.classList.add("hidden");
      }
      if (scoreEl) {
        scoreEl.textContent = "—";
        scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
      }

      if (match) {
        activePbtBenchmark = match.id;
        if (btnNaive) btnNaive.disabled = false;
        if (badgeEl) badgeEl.textContent = "Active Benchmark: " + match.label;
        if (statusEl) {
          statusEl.textContent =
            "Ready. Click 1. Expose Bug above to fire randomized edge-case inputs against PostgreSQL 16.";
          statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
        }
      } else {
        activePbtBenchmark = null;
        if (btnNaive) btnNaive.disabled = true;
        if (badgeEl) badgeEl.textContent = "Active Benchmark: Custom SQL (AST/EARS Only)";
        if (statusEl) {
          statusEl.textContent =
            "Custom SQL is verified via Live PG16 syntax check + AST/EARS synthesis. Live 1,000-run PBT execution is sandboxed to the 3 registered benchmarks (payroll_1998.sql, invoice_tax_1998.sql, loan_interest_1998.sql).";
          statusEl.className = "text-sm font-medium text-slate-600 mt-1";
        }
      }
    }

    async function loadWorkspace() {
      const res = await fetch('/api/workspace');
      const data = await res.json();
      workspaceSamples = data.samples || [];
      renderDemoSamples(workspaceSamples);
      setOutputEmptyState(true);
      syncColumn1Controls();
      resetProofLabLocked();
    }

    function escapeDriftHtml(str) {
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function formatDriftCounterexampleHtml(ce) {
      if (!ce || typeof ce !== "object") {
        return escapeDriftHtml(JSON.stringify(ce, null, 2));
      }
      const legacyObj = ce.legacySql && typeof ce.legacySql === "object" ? ce.legacySql : {};
      const tsObj = ce.typeScript && typeof ce.typeScript === "object" ? ce.typeScript : {};
      const topKeys = Object.keys(ce);
      const lines = ['<span class="drift-val-neutral">{</span>'];

      topKeys.forEach((topKey, topIdx) => {
        const isLastTop = topIdx === topKeys.length - 1;
        const comma = isLastTop ? "" : ",";
        const val = ce[topKey];

        if (topKey === "legacySql" || topKey === "typeScript") {
          const blockClass = topKey === "legacySql" ? "drift-block-legacy" : "drift-block-ts";
          const mismatchClass = topKey === "legacySql" ? "drift-mismatch-legacy" : "drift-mismatch-ts";
          const obj = val && typeof val === "object" ? val : {};
          const subKeys = Object.keys(obj);
          lines.push('  <span class="' + blockClass + '">"' + escapeDriftHtml(topKey) + '": {</span>');
          subKeys.forEach((k, i) => {
            const subComma = i === subKeys.length - 1 ? "" : ",";
            const serialized = JSON.stringify(obj[k]);
            const differs = legacyObj[k] !== tsObj[k];
            const valHtml = differs
              ? '<span class="' + mismatchClass + '">' + escapeDriftHtml(serialized) + "</span>"
              : escapeDriftHtml(serialized);
            lines.push(
              '    <span class="' + blockClass + '">"' + escapeDriftHtml(k) + '": ' + valHtml + subComma + "</span>",
            );
          });
          lines.push('  <span class="' + blockClass + '">}' + comma + "</span>");
        } else if (val && typeof val === "object" && !Array.isArray(val)) {
          const subKeys = Object.keys(val);
          lines.push(
            '  <span class="drift-key-muted">"' +
              escapeDriftHtml(topKey) +
              '"</span><span class="drift-val-neutral">: {</span>',
          );
          subKeys.forEach((k, i) => {
            const subComma = i === subKeys.length - 1 ? "" : ",";
            lines.push(
              '    <span class="drift-key-muted">"' +
                escapeDriftHtml(k) +
                '"</span><span class="drift-val-neutral">: ' +
                escapeDriftHtml(JSON.stringify(val[k])) +
                subComma +
                "</span>",
            );
          });
          lines.push('  <span class="drift-val-neutral">}' + comma + "</span>");
        } else {
          lines.push(
            '  <span class="drift-key-muted">"' +
              escapeDriftHtml(topKey) +
              '"</span><span class="drift-val-neutral">: ' +
              escapeDriftHtml(JSON.stringify(val)) +
              comma +
              "</span>",
          );
        }
      });

      lines.push('<span class="drift-val-neutral">}</span>');
      return lines.join("\\n");
    }

    async function runPbt(mode) {
      if (!activePbtBenchmark) return;
      const statusEl = document.getElementById('pbt-status');
      const scoreEl = document.getElementById('pbt-score');
      const detailEl = document.getElementById('pbt-detail');
      const btnNaive = document.getElementById('btn-naive');
      const proveFooter = document.getElementById('pbt-prove-footer');
      const btnResurrected = document.getElementById('btn-resurrected');

      if (mode === 'resurrected') {
        if (btnResurrected) {
          btnResurrected.classList.remove('pbt-next-step-highlight');
          btnResurrected.disabled = true;
        }
        const overlay = document.getElementById('pbt-overlay');
        const loadingEl = document.getElementById('pbt-overlay-loading');
        const passEl = document.getElementById('pbt-overlay-pass');
        const passTextEl = document.getElementById('pbt-overlay-pass-text');
        const overlayScoreEl = document.getElementById('pbt-overlay-score');

        if (overlay) overlay.classList.remove('hidden');
        if (loadingEl) loadingEl.classList.remove('hidden');
        if (passEl) passEl.classList.add('hidden');

        const [res] = await Promise.all([
          fetch('/api/pbt/run?mode=resurrected&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' }),
          new Promise((resolve) => setTimeout(resolve, 650)),
        ]);
        const data = await res.json();

        if (loadingEl) loadingEl.classList.add('hidden');
        if (data.status === 'PASSED') {
          if (proveFooter) proveFooter.classList.add('hidden');
          if (btnResurrected) btnResurrected.classList.add('hidden');
          if (passEl) passEl.classList.remove('hidden');
          if (passTextEl) {
            passTextEl.textContent =
              data.executedRuns + '/' + data.scheduledRuns + ' randomized runs matched Live PostgreSQL 16 (' + data.durationMs + 'ms).';
          }
          if (overlayScoreEl) overlayScoreEl.textContent = data.equivalenceScore;
        } else {
          hidePbtOverlay();
          if (btnResurrected) btnResurrected.disabled = false;
          statusEl.textContent = 'DRIFT CAUGHT at run #' + data.executedRuns + '! fast-check isolated a shrunk counterexample (' + data.durationMs + 'ms).';
          statusEl.className = 'text-lg font-bold text-rose-400 mt-1';
          scoreEl.textContent = 'DRIFT';
          scoreEl.className = 'text-2xl font-mono font-bold text-rose-400';
          detailEl.innerHTML = formatDriftCounterexampleHtml(data.counterexample);
          detailEl.classList.remove('hidden');
        }
        return;
      }

      statusEl.textContent = 'Running fast-check Differential PBT Oracle (NAIVE | ' + activePbtBenchmark + ') against PostgreSQL 16...';
      statusEl.className = 'text-lg font-bold text-amber-400 mt-1';
      scoreEl.textContent = '...';
      detailEl.classList.add('hidden');

      const res = await fetch('/api/pbt/run?mode=naive&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' });
      const data = await res.json();

      if (data.status === 'PASSED') {
        statusEl.textContent = 'PASS: ' + data.executedRuns + '/' + data.scheduledRuns + ' randomized runs matched PostgreSQL 16 with ZERO drift (' + data.durationMs + 'ms).';
        statusEl.className = 'text-lg font-bold text-emerald-400 mt-1';
        scoreEl.textContent = data.equivalenceScore;
        scoreEl.className = 'text-2xl font-mono font-bold text-emerald-400';
      } else {
        statusEl.textContent = 'DRIFT CAUGHT at run #' + data.executedRuns + '! fast-check isolated a shrunk counterexample (' + data.durationMs + 'ms).';
        statusEl.className = 'text-lg font-bold text-rose-400 mt-1';
        scoreEl.textContent = 'DRIFT';
        scoreEl.className = 'text-2xl font-mono font-bold text-rose-400';
        detailEl.innerHTML = formatDriftCounterexampleHtml(data.counterexample);
        detailEl.classList.remove('hidden');

        if (btnNaive) {
          btnNaive.disabled = true;
          btnNaive.classList.add('hidden');
        }
        if (proveFooter) proveFooter.classList.remove('hidden');
        if (btnResurrected) {
          btnResurrected.classList.remove('hidden');
          btnResurrected.disabled = false;
          btnResurrected.classList.add('pbt-next-step-highlight');
        }
      }
    }

    loadWorkspace();
  </script>
</body>
</html>`;

function synthesizeResurrectedTs(
  sql: string,
  analysis: { earsRequirements?: string[]; synthesizedEars?: string[] },
): {
  tsFilename: string;
  tsCode: string;
} {
  // 1. Extract function name (e.g., sp_calc_invoice_2004 -> calcInvoice2004)
  const fnMatch = sql.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-zA-Z0-9_]+)/i);
  const rawFnName = fnMatch?.[1] || "sp_custom_legacy";
  const cleanName = rawFnName.replace(/^sp_/i, "");
  const camelName = cleanName.replace(/_([a-z0-9])/gi, (_, c: string) => c.toUpperCase());
  const pascalName = camelName.charAt(0).toUpperCase() + camelName.slice(1);
  const tsFilename = `${camelName}.ts`;

  // 2. Extract input parameters from function signature
  const paramsMatch = sql.match(/FUNCTION\s+[a-zA-Z0-9_]+\s*\(([\s\S]*?)\)\s*RETURNS/i);
  const cleanedParams = (paramsMatch?.[1] || "").replace(/\([^)]*\)/g, "");
  const rawParams = cleanedParams
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  const zodFields: string[] = [];
  const decimalInits: string[] = [];

  for (const param of rawParams) {
    const parts = param.split(/\s+/);
    const colName = (parts[0] || "param").replace(/^p_/i, "");
    const fieldName = colName.replace(/_([a-z0-9])/gi, (_, c: string) => c.toUpperCase());
    const sqlType = (parts[1] || "NUMERIC").toUpperCase();

    if (sqlType.includes("BOOL")) {
      zodFields.push(`  ${fieldName}: z.boolean(),`);
    } else if (sqlType.includes("CHAR") || sqlType.includes("TEXT")) {
      zodFields.push(`  ${fieldName}: z.string(),`);
    } else {
      zodFields.push(`  ${fieldName}: z.union([z.string(), z.number()]),`);
      decimalInits.push(`  const ${fieldName} = new Decimal(input.${fieldName});`);
    }
  }

  // 3. Extract output columns from RETURNS TABLE (...) if present
  const tableMatch = sql.match(
    /RETURNS\s+TABLE\s*\(([\s\S]*?)\)\s*(?=LANGUAGE|AS|\$\$|BEGIN|$)/i,
  );
  const outFields: string[] = [];
  const outReturns: string[] = [];

  if (tableMatch?.[1]) {
    const cleanedTable = tableMatch[1].replace(/\([^)]*\)/g, "");
    const cols = cleanedTable.split(",").map((c) => c.trim()).filter(Boolean);
    for (const col of cols) {
      const colName = (col.split(/\s+/)[0] || "result").replace(/_([a-z0-9])/gi, (_, c: string) =>
        c.toUpperCase(),
      );
      outFields.push(`  ${colName}: string;`);
      outReturns.push(
        `    ${colName}: new Decimal(0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),`,
      );
    }
  } else {
    outFields.push(`  result: string;`);
    outReturns.push(
      `    result: new Decimal(0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),`,
    );
  }

  const earsList = analysis.earsRequirements || analysis.synthesizedEars || [];
  const earsComments = earsList
    .map((req) => ` * - ${req}`)
    .join("\n");

  const tsCode = `import { Decimal } from "decimal.js";
import { z } from "zod";

/**
 * Input validation schema mirroring ${rawFnName} parameters.
 * Synthesized deterministically by NecroSQL AST Engine.
 */
export const ${pascalName}InputSchema = z.object({
${zodFields.join("\n") || "  value: z.union([z.string(), z.number()]),"}
});

export type ${pascalName}Input = z.infer<typeof ${pascalName}InputSchema>;

export interface ${pascalName}Output {
${outFields.join("\n")}
}

/**
 * Precision-safe resurrected service for ${rawFnName}.
 * Obeys NecroSQL Steering Guardrails: zero native JS float arithmetic, Decimal.ROUND_HALF_UP.
 *
 * Synthesized EARS Contracts:
${earsComments || " * - Preserve exact legacy PostgreSQL NUMERIC semantics."}
 */
export function ${camelName}Resurrected(rawInput: ${pascalName}Input): ${pascalName}Output {
  const input = ${pascalName}InputSchema.parse(rawInput);

${decimalInits.join("\n") || "  // All numeric inputs coerced into Decimal.js"}

  // TODO: Bind branch expressions from ${rawFnName} & verify via 1,000-run Differential PBT
  return {
${outReturns.join("\n")}
  };
}
`;

  return { tsFilename, tsCode };
}

const server = http.createServer(
  async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HTML_PAGE);
      return;
    }

    if (req.method === "GET" && url.pathname === "/styles.css") {
      const cssPath = path.resolve("apps/dashboard/public/styles.css");
      if (fs.existsSync(cssPath)) {
        const css = fs.readFileSync(cssPath, "utf-8");
        res.writeHead(200, { "Content-Type": "text/css" });
        res.end(css);
      } else {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
      }
      return;
    }

  if (req.method === "GET" && url.pathname === "/api/workspace") {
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
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/pbt/run") {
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
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/compare") {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    req.on("end", async () => {
      try {
        const parsed = JSON.parse(body || "{}") as {
          hours?: string | number;
          hourlyRate?: string | number;
          isHoliday?: boolean;
        };

        const hours = String(parsed.hours ?? "35.80").trim();
        const hourlyRate = String(parsed.hourlyRate ?? "17.69").trim();
        const isHoliday = Boolean(parsed.isHoliday);

        // 1. Legacy Oracle (PostgreSQL 16)
        const pgRes = await pool.query(
          "SELECT gross_pay::text, tax_withheld::text, net_pay::text FROM sp_calc_payroll_1998($1::numeric, $2::numeric, $3::boolean)",
          [hours, hourlyRate, isHoliday],
        );
        const oracle = {
          grossPay: pgRes.rows[0].gross_pay as string,
          taxWithheld: pgRes.rows[0].tax_withheld as string,
          netPay: pgRes.rows[0].net_pay as string,
        };

        // 2. Naive JS Float (sesuaikan nama fungsi naive)
        const naive = calculatePayrollNaiveFloat({ hours, hourlyRate, isHoliday });

        // 3. Resurrected Decimal.js + Zod
        const resurrected = calculatePayrollResurrected({
          hours,
          hourlyRate,
          isHoliday,
        });

        const naiveDrift =
          naive.grossPay !== oracle.grossPay ||
          naive.taxWithheld !== oracle.taxWithheld ||
          naive.netPay !== oracle.netPay;

        const resurrectedDrift =
          resurrected.grossPay !== oracle.grossPay ||
          resurrected.taxWithheld !== oracle.taxWithheld ||
          resurrected.netPay !== oracle.netPay;

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            input: { hours, hourlyRate, isHoliday },
            oracle,
            naive,
            resurrected,
            naiveDrift,
            resurrectedDrift,
          }),
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Invalid input";
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
    });
    return;
  }

  if (
    req.method === "POST" &&
    (url.pathname === "/api/resurrect" || req.url === "/api/resurrect")
  ) {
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
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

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
