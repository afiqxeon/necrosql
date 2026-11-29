-- ============================================================================
-- LEGACY STORED PROCEDURE: sp_calc_invoice_1998
-- Original System: ERP-98 Accounts Receivable & Billing Engine (Circa 1998)
-- Semantics:
--   * Uses exact NUMERIC arithmetic with HALF_UP rounding (PostgreSQL default).
--   * Tiered volume discounts: 12% (>= $10,000), 5% (>= $2,500), 0% (< $2,500).
--   * Applies sales tax rate after discount, rounded to 2 decimal places.
--   * Non-positive subtotal or negative tax rate immediately returns zeroes.
-- ============================================================================

CREATE OR REPLACE FUNCTION sp_calc_invoice_1998(
    p_subtotal NUMERIC,
    p_tax_rate NUMERIC,
    p_is_tax_exempt BOOLEAN
)
RETURNS TABLE (
    discount_amount NUMERIC(12, 2),
    taxable_amount NUMERIC(12, 2),
    tax_amount NUMERIC(12, 2),
    total_due NUMERIC(12, 2)
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_discount_rate NUMERIC := 0.00;
    v_discount NUMERIC := 0.00;
    v_taxable NUMERIC := 0.00;
    v_tax NUMERIC := 0.00;
    v_total NUMERIC := 0.00;
BEGIN
    IF p_subtotal IS NULL OR p_tax_rate IS NULL OR p_subtotal <= 0 OR p_tax_rate < 0 THEN
        RETURN QUERY SELECT 0.00::NUMERIC(12, 2), 0.00::NUMERIC(12, 2), 0.00::NUMERIC(12, 2), 0.00::NUMERIC(12, 2);
        RETURN;
    END IF;

    IF p_subtotal >= 10000.00 THEN
        v_discount_rate := 0.12;
    ELSIF p_subtotal >= 2500.00 THEN
        v_discount_rate := 0.05;
    ELSE
        v_discount_rate := 0.00;
    END IF;

    v_discount := ROUND(p_subtotal * v_discount_rate, 2);
    v_taxable := ROUND(p_subtotal - v_discount, 2);

    IF p_is_tax_exempt THEN
        v_tax := 0.00;
    ELSE
        v_tax := ROUND(v_taxable * p_tax_rate, 2);
    END IF;

    v_total := ROUND(v_taxable + v_tax, 2);

    RETURN QUERY SELECT v_discount::NUMERIC(12, 2), v_taxable::NUMERIC(12, 2), v_tax::NUMERIC(12, 2), v_total::NUMERIC(12, 2);
END;
$$;
