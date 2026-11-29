-- ============================================================================
-- LEGACY STORED PROCEDURE: sp_calc_loan_interest_1998
-- Original System: Bank-98 Commercial Loan Servicing Core (Circa 1998)
-- Semantics:
--   * Uses exact NUMERIC arithmetic with HALF_UP rounding (PostgreSQL default).
--   * Daily simple interest accrual based on 365-day year convention.
--   * Grace period of 5 days overdue; tiered late fees after grace period.
--   * Non-positive principal or negative days immediately return zeroes.
-- ============================================================================

CREATE OR REPLACE FUNCTION sp_calc_loan_interest_1998(
    p_principal NUMERIC,
    p_annual_rate NUMERIC,
    p_days_elapsed INTEGER,
    p_days_overdue INTEGER
)
RETURNS TABLE (
    accrued_interest NUMERIC(12, 2),
    late_fee NUMERIC(12, 2),
    total_payoff NUMERIC(12, 2)
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_interest NUMERIC := 0.00;
    v_late_fee NUMERIC := 0.00;
    v_total NUMERIC := 0.00;
BEGIN
    IF p_principal IS NULL OR p_annual_rate IS NULL OR p_principal <= 0 OR p_annual_rate < 0 OR p_days_elapsed <= 0 THEN
        RETURN QUERY SELECT 0.00::NUMERIC(12, 2), 0.00::NUMERIC(12, 2), 0.00::NUMERIC(12, 2);
        RETURN;
    END IF;

    v_interest := ROUND((p_principal * p_annual_rate * p_days_elapsed) / 365.0, 2);

    IF p_days_overdue <= 5 THEN
        v_late_fee := 0.00;
    ELSIF p_days_overdue <= 30 THEN
        v_late_fee := ROUND(GREATEST(25.00, v_interest * 0.05), 2);
    ELSE
        v_late_fee := ROUND(50.00 + (p_principal * 0.015), 2);
    END IF;

    v_total := ROUND(p_principal + v_interest + v_late_fee, 2);

    RETURN QUERY SELECT v_interest::NUMERIC(12, 2), v_late_fee::NUMERIC(12, 2), v_total::NUMERIC(12, 2);
END;
$$;
