import { Decimal } from "decimal.js";
import { z } from "zod";

/**
 * Input validation schema mirroring sp_calc_invoice_1998 parameters.
 */
export const InvoiceTaxInputSchema = z.object({
  subtotal: z.union([z.string(), z.number()]),
  taxRate: z.union([z.string(), z.number()]),
  isTaxExempt: z.boolean(),
});

export type InvoiceTaxInput = z.infer<typeof InvoiceTaxInputSchema>;

export interface InvoiceTaxOutput {
  discountAmount: string;
  taxableAmount: string;
  taxAmount: string;
  totalDue: string;
}

/**
 * Precision-safe resurrected implementation of sp_calc_invoice_1998.
 * Strictly obeys NecroSQL Steering Guardrails: zero native JS float arithmetic.
 */
export function calculateInvoiceTaxResurrected(rawInput: InvoiceTaxInput): InvoiceTaxOutput {
  const input = InvoiceTaxInputSchema.parse(rawInput);

  const subtotal = new Decimal(input.subtotal);
  const taxRate = new Decimal(input.taxRate);

  if (subtotal.lte(0) || taxRate.lt(0)) {
    return {
      discountAmount: "0.00",
      taxableAmount: "0.00",
      taxAmount: "0.00",
      totalDue: "0.00",
    };
  }

  let discountRate: Decimal;
  if (subtotal.gte(new Decimal("10000.00"))) {
    discountRate = new Decimal("0.12");
  } else if (subtotal.gte(new Decimal("2500.00"))) {
    discountRate = new Decimal("0.05");
  } else {
    discountRate = new Decimal("0.00");
  }

  const discount = subtotal.mul(discountRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const taxable = subtotal.minus(discount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const tax = input.isTaxExempt
    ? new Decimal("0.00")
    : taxable.mul(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const total = taxable.plus(tax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    discountAmount: discount.toFixed(2),
    taxableAmount: taxable.toFixed(2),
    taxAmount: tax.toFixed(2),
    totalDue: total.toFixed(2),
  };
}

/**
 * Intentionally naive native-float implementation (for Differential PBT comparison).
 * Demonstrates IEEE-754 floating-point & Math.round drift against PostgreSQL NUMERIC.
 */
export function calculateInvoiceTaxNaiveFloat(rawInput: InvoiceTaxInput): InvoiceTaxOutput {
  const subtotal = Number(rawInput.subtotal);
  const taxRate = Number(rawInput.taxRate);

  if (subtotal <= 0 || taxRate < 0) {
    return {
      discountAmount: "0.00",
      taxableAmount: "0.00",
      taxAmount: "0.00",
      totalDue: "0.00",
    };
  }

  let discountRate = 0.0;
  if (subtotal >= 10000) discountRate = 0.12;
  else if (subtotal >= 2500) discountRate = 0.05;

  const discount = Math.round(subtotal * discountRate * 100) / 100;
  const taxable = Math.round((subtotal - discount) * 100) / 100;
  const tax = rawInput.isTaxExempt ? 0 : Math.round(taxable * taxRate * 100) / 100;
  const total = Math.round((taxable + tax) * 100) / 100;

  return {
    discountAmount: discount.toFixed(2),
    taxableAmount: taxable.toFixed(2),
    taxAmount: tax.toFixed(2),
    totalDue: total.toFixed(2),
  };
}
