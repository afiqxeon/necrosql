import { Decimal } from "decimal.js";
import { z } from "zod";

/**
 * Input validation schema mirroring sp_calc_loan_interest_1998 parameters.
 */
export const LoanInterestInputSchema = z.object({
  principal: z.union([z.string(), z.number()]),
  annualRate: z.union([z.string(), z.number()]),
  daysElapsed: z.number().int(),
  daysOverdue: z.number().int(),
});

export type LoanInterestInput = z.infer<typeof LoanInterestInputSchema>;

export interface LoanInterestOutput {
  accruedInterest: string;
  lateFee: string;
  totalPayoff: string;
}

/**
 * Precision-safe resurrected implementation of sp_calc_loan_interest_1998.
 * Strictly obeys NecroSQL Steering Guardrails: zero native JS float arithmetic.
 */
export function calculateLoanInterestResurrected(
  rawInput: LoanInterestInput,
): LoanInterestOutput {
  const input = LoanInterestInputSchema.parse(rawInput);

  const principal = new Decimal(input.principal);
  const annualRate = new Decimal(input.annualRate);

  if (principal.lte(0) || annualRate.lt(0) || input.daysElapsed <= 0) {
    return {
      accruedInterest: "0.00",
      lateFee: "0.00",
      totalPayoff: "0.00",
    };
  }

  const interest = principal
    .mul(annualRate)
    .mul(input.daysElapsed)
    .div(365)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  let lateFee: Decimal;
  if (input.daysOverdue <= 5) {
    lateFee = new Decimal("0.00");
  } else if (input.daysOverdue <= 30) {
    lateFee = Decimal.max(
      new Decimal("25.00"),
      interest.mul(new Decimal("0.05")),
    ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else {
    lateFee = new Decimal("50.00")
      .plus(principal.mul(new Decimal("0.015")))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  const total = principal
    .plus(interest)
    .plus(lateFee)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    accruedInterest: interest.toFixed(2),
    lateFee: lateFee.toFixed(2),
    totalPayoff: total.toFixed(2),
  };
}

/**
 * Intentionally naive native-float implementation (for Differential PBT comparison).
 * Demonstrates IEEE-754 floating-point & Math.round drift against PostgreSQL NUMERIC.
 */
export function calculateLoanInterestNaiveFloat(
  rawInput: LoanInterestInput,
): LoanInterestOutput {
  const principal = Number(rawInput.principal);
  const annualRate = Number(rawInput.annualRate);
  const daysElapsed = rawInput.daysElapsed;
  const daysOverdue = rawInput.daysOverdue;

  if (principal <= 0 || annualRate < 0 || daysElapsed <= 0) {
    return {
      accruedInterest: "0.00",
      lateFee: "0.00",
      totalPayoff: "0.00",
    };
  }

  const interest = Math.round(((principal * annualRate * daysElapsed) / 365.0) * 100) / 100;

  let lateFee = 0;
  if (daysOverdue <= 5) {
    lateFee = 0;
  } else if (daysOverdue <= 30) {
    lateFee = Math.round(Math.max(25.0, interest * 0.05) * 100) / 100;
  } else {
    lateFee = Math.round((50.0 + principal * 0.015) * 100) / 100;
  }

  const total = Math.round((principal + interest + lateFee) * 100) / 100;

  return {
    accruedInterest: interest.toFixed(2),
    lateFee: lateFee.toFixed(2),
    totalPayoff: total.toFixed(2),
  };
}
