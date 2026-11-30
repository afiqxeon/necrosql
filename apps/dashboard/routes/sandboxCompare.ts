import type http from "node:http";
import { z } from "zod";
import {
  calculatePayrollResurrected,
  calculatePayrollNaiveFloat,
  calculateInvoiceTaxResurrected,
  calculateInvoiceTaxNaiveFloat,
  calculateLoanInterestResurrected,
  calculateLoanInterestNaiveFloat,
} from "@necrosql/resurrected-services";
import { readRequestBody } from "../lib/http.js";
import {
  queryLegacyOracle,
  queryInvoiceTaxOracle,
  queryLoanInterestOracle,
} from "../lib/oracle.js";

const BenchmarkEnum = z.enum([
  "payroll_1998.sql",
  "invoice_tax_1998.sql",
  "loan_interest_1998.sql",
]);

const NumericInputSchema = z
  .union([z.number(), z.string()])
  .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
  .refine(
    (val) => val.length > 0 && /^-?\d+(\.\d+)?$/.test(val) && Number.isFinite(Number(val)),
    { message: "Must be a valid finite decimal number" },
  );

const PayrollInputsSchema = z.object({
  hours: NumericInputSchema,
  hourlyRate: NumericInputSchema,
  isHoliday: z.boolean().default(false),
});

const InvoiceTaxInputsSchema = z.object({
  subtotal: NumericInputSchema,
  taxRate: NumericInputSchema,
  isTaxExempt: z.boolean().default(false),
});

const LoanInterestInputsSchema = z.object({
  principal: NumericInputSchema,
  annualRate: NumericInputSchema,
  daysElapsed: z.coerce.number().int().min(0).max(36500),
  daysOverdue: z.coerce.number().int().min(0).max(36500),
});

const SandboxRequestSchema = z.object({
  benchmark: BenchmarkEnum,
  inputs: z.record(z.string(), z.unknown()),
});

function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

export async function handleSandboxCompare(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  try {
    const rawBody = await readRequestBody(req, 16384);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody || "{}");
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid JSON request body" }));
      return;
    }

    const requestParsed = SandboxRequestSchema.safeParse(parsedJson);
    if (!requestParsed.success) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: formatZodError(requestParsed.error) }));
      return;
    }

    const { benchmark, inputs } = requestParsed.data;

    let pgOracle: Record<string, string>;
    let naiveFloat: Record<string, string>;
    let necroDecimal: Record<string, string>;
    let normalizedInputs: Record<string, unknown>;

    if (benchmark === "payroll_1998.sql") {
      const validated = PayrollInputsSchema.safeParse(inputs);
      if (!validated.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: formatZodError(validated.error) }));
        return;
      }
      const { hours, hourlyRate, isHoliday } = validated.data;
      normalizedInputs = { hours, hourlyRate, isHoliday };
      const [oracleRes, naiveRes, necroRes] = await Promise.all([
        queryLegacyOracle(hours, hourlyRate, isHoliday),
        Promise.resolve(calculatePayrollNaiveFloat({ hours, hourlyRate, isHoliday })),
        Promise.resolve(calculatePayrollResurrected({ hours, hourlyRate, isHoliday })),
      ]);
      pgOracle = { ...oracleRes };
      naiveFloat = { ...naiveRes };
      necroDecimal = { ...necroRes };
    } else if (benchmark === "invoice_tax_1998.sql") {
      const validated = InvoiceTaxInputsSchema.safeParse(inputs);
      if (!validated.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: formatZodError(validated.error) }));
        return;
      }
      const { subtotal, taxRate, isTaxExempt } = validated.data;
      normalizedInputs = { subtotal, taxRate, isTaxExempt };
      const [oracleRes, naiveRes, necroRes] = await Promise.all([
        queryInvoiceTaxOracle(subtotal, taxRate, isTaxExempt),
        Promise.resolve(calculateInvoiceTaxNaiveFloat({ subtotal, taxRate, isTaxExempt })),
        Promise.resolve(calculateInvoiceTaxResurrected({ subtotal, taxRate, isTaxExempt })),
      ]);
      pgOracle = { ...oracleRes };
      naiveFloat = { ...naiveRes };
      necroDecimal = { ...necroRes };
    } else {
      const validated = LoanInterestInputsSchema.safeParse(inputs);
      if (!validated.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: formatZodError(validated.error) }));
        return;
      }
      const { principal, annualRate, daysElapsed, daysOverdue } = validated.data;
      normalizedInputs = { principal, annualRate, daysElapsed, daysOverdue };
      const [oracleRes, naiveRes, necroRes] = await Promise.all([
        queryLoanInterestOracle(principal, annualRate, daysElapsed, daysOverdue),
        Promise.resolve(
          calculateLoanInterestNaiveFloat({ principal, annualRate, daysElapsed, daysOverdue }),
        ),
        Promise.resolve(
          calculateLoanInterestResurrected({ principal, annualRate, daysElapsed, daysOverdue }),
        ),
      ]);
      pgOracle = { ...oracleRes };
      naiveFloat = { ...naiveRes };
      necroDecimal = { ...necroRes };
    }

    const keys = Object.keys(pgOracle);
    const driftFields = keys.filter((k) => naiveFloat[k] !== pgOracle[k]);
    const driftDetected = driftFields.length > 0;
    const necroExactMatch = keys.every((k) => necroDecimal[k] === pgOracle[k]);

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        benchmark,
        inputs: normalizedInputs,
        pgOracle,
        naiveFloat,
        necroDecimal,
        driftDetected,
        driftFields,
        necroExactMatch,
      }),
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Sandbox comparison failed";
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: message }));
  }
}
