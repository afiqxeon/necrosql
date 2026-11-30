/**
 * Deterministically synthesizes a Decimal.js + Zod TypeScript service skeleton
 * from legacy PL/pgSQL source and extracted EARS requirements.
 */
export function synthesizeResurrectedTs(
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
  const earsComments = earsList.map((req) => ` * - ${req}`).join("\n");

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
