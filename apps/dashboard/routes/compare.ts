import type http from "node:http";
import {
  calculatePayrollResurrected,
  calculatePayrollNaiveFloat,
} from "../../../packages/resurrected-services/src/payroll1998.js";
import { pool } from "../lib/pool.js";

export function handleCompare(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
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

      const pgRes = await pool.query(
        "SELECT gross_pay::text, tax_withheld::text, net_pay::text FROM sp_calc_payroll_1998($1::numeric, $2::numeric, $3::boolean)",
        [hours, hourlyRate, isHoliday],
      );
      const oracle = {
        grossPay: pgRes.rows[0].gross_pay as string,
        taxWithheld: pgRes.rows[0].tax_withheld as string,
        netPay: pgRes.rows[0].net_pay as string,
      };

      const naive = calculatePayrollNaiveFloat({ hours, hourlyRate, isHoliday });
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
}
