import fc from "fast-check";
import {
  calculatePayrollResurrected,
  calculatePayrollNaiveFloat,
  type PayrollOutput,
} from "../../../packages/resurrected-services/src/payroll1998.js";
import {
  calculateInvoiceTaxResurrected,
  calculateInvoiceTaxNaiveFloat,
  type InvoiceTaxOutput,
} from "../../../packages/resurrected-services/src/invoiceTax1998.js";
import {
  calculateLoanInterestResurrected,
  calculateLoanInterestNaiveFloat,
  type LoanInterestOutput,
} from "../../../packages/resurrected-services/src/loanInterest1998.js";
import { pool } from "./pool.js";

export type BenchmarkId =
  | "payroll_1998"
  | "invoice_tax_1998"
  | "loan_interest_1998";

export async function queryLegacyOracle(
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

export async function queryInvoiceTaxOracle(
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

export async function queryLoanInterestOracle(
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

export function normalizeBenchmark(raw: string | null | undefined): BenchmarkId {
  if (raw === "invoice_tax_1998" || raw === "sp_calc_invoice_1998") {
    return "invoice_tax_1998";
  }
  if (raw === "loan_interest_1998" || raw === "sp_calc_loan_interest_1998") {
    return "loan_interest_1998";
  }
  return "payroll_1998";
}

export async function runDifferentialPbt(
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
