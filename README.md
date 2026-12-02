# NecroSQL

**Live Demo:** [https://necro.dosan.my.id](https://necro.dosan.my.id) · **Category:** Kiroween 2026 · Resurrection · **Stack:** TypeScript · PostgreSQL 16 · Decimal.js · Zod · fast-check · Docker

---

**Nobody dares to rewrite 1998 SQL stored procedures.**

One wrong rounding mode and payroll leaks thousands of dollars. One missed `NULL` branch and month-end billing crashes at 2 AM.

So 2,000-line legacy SQL procedures sit untouched in production for decades—slow, untestable, and impossible to scale.

Everyone says, _"Just paste the SQL into an LLM and ask for TypeScript."_

**Here is the catch nobody talks about:**

Unit tests pass. Production silently leaks 1 cent.

Native JavaScript floats turn `0.1 + 0.2` into `0.30000000000000004`. LLMs quietly swap `ROUND_HALF_UP` for `ROUND_HALF_EVEN`. Five hand-picked unit tests turn green—while hidden edge cases corrupt financial ledgers one cent at a time.

Any LLM can spit out TypeScript. Almost none survive **1,000 randomized edge cases against live PostgreSQL 16**.

**So for Kiroween 2026 (Category: Resurrection), I built NecroSQL.**

NecroSQL does not guess. It parses dead PL/pgSQL into a deterministic **Abstract Syntax Tree (AST) & Control-Flow Graph**, compiles every branch into **Kiro EARS Specifications**, synthesizes precision-safe **TypeScript (`Decimal.js` + `Zod`)**, and proves `100.0000%` behavioral equivalence via **Differential Property-Based Testing (`fast-check`) against Live PostgreSQL 16**.

Zero guesswork. Zero silent rounding drift.

---

## See It Break—Then Prove Zero Drift Live

Open **[https://necro.dosan.my.id](https://necro.dosan.my.id)** and test both workflows in under 60 seconds:

### 1. 3-Column Resurrection Studio

- **Column 1 — Corpse Code (PL/pgSQL):** Pick one of the 3 built-in 1998 benchmarks and click **`Apply ↓`**, or paste / **`Upload .sql`** your own stored procedure, then click **`Resurrect SQL`**.
- **Column 2 — AST & EARS Spec:** Inspect live PostgreSQL 16 syntax validation, CFG branch counts, `ROUND` operation tracking, and synthesized **Kiro EARS** requirements.
- **Column 3 — Resurrected TS:** Copy or download the generated `Decimal.js` + `Zod` TypeScript service. Toggle **`Diff vs Naive`** to compare a broken naive float rewrite against Kiro-enforced `Decimal.ROUND_HALF_UP`, or click any **Kiro badge** to inspect the actual `.kiro/` files directly in-app.

### 2. Standalone Verification Lab Modal (2 Tabs)

Launch anytime—before or after resurrection—via **`See It Break Live →`** / **`⚡ Prove Zero Drift →`**, and switch between all 3 live PostgreSQL 16 benchmarks directly from the modal header:

- **Tab 1 — Differential PBT (`1,000 Runs`):**
  1. Click **`1. Expose Bug: Naive Float PBT`** to watch standard JS `number` + `Math.round` fail against PostgreSQL 16 and isolate a shrunk 1-cent IEEE-754 drift counterexample.
  2. Click **`2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)`** to prove **`100.0000%`** equivalence across 1,000 randomized inputs and export the audit report (**`.md`** or **`.json`**).
- **Tab 2 — Interactive 3-Way Sandbox:**
  - Click **`⚡ Load 1-Cent Drift Preset`** or enter your own edge-case numbers to compare **Live PostgreSQL 16 (Oracle)**, **Naive JS Float**, and **NecroSQL (`Decimal.js`)** side-by-side in real time.

---

## 3 Built-In 1998 Benchmarks

All three legacy PL/pgSQL procedures are auto-registered in Live PostgreSQL 16 on container startup:

| Benchmark                               | Domain                 | Core Legacy Logic                                                                 |
| --------------------------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `legacy-corpses/payroll_1998.sql`       | ERP-98 Payroll Batch   | Overtime multipliers (`1.5x` / `2.0x`), progressive tax brackets, `ROUND(..., 2)` |
| `legacy-corpses/invoice_tax_1998.sql`   | ERP-98 Invoice & Tax   | Tiered volume discounts (`5%` / `12%`), sales tax exemption, `ROUND(..., 2)`      |
| `legacy-corpses/loan_interest_1998.sql` | Bank-98 Loan Servicing | 365-day daily interest accrual, grace period, tiered late fees, `ROUND(..., 2)`   |

---

## How Kiro Powers NecroSQL

Every guardrail in NecroSQL is enforced through native Kiro primitives—not fragile prompt wishes:

- **Spec-Driven Resurrection (`.kiro/specs/necrosql-resurrection/requirements.md`):** Translates legacy SQL branches into formal EARS requirements before a single line of TypeScript is written.
- **Deterministic Steering Guardrails (`.kiro/steering/resurrection-guardrails.md`):** Enforces a strict Zero-Float policy (`Decimal.js` + `Decimal.ROUND_HALF_UP` + `Zod`) across all generated services.
- **Automated PBT Agent Hooks (`.kiro/hooks/pbt-on-resurrect.kiro.hook`):** Automatically triggers `fast-check` differential verification against PostgreSQL 16 on changes inside `packages/resurrected-services/`.
- **Custom Slash Workflow (`.kiro/prompts/resurrect-legacy.md`):** Chains AST extraction, EARS synthesis, service generation, and differential PBT verification in one repeatable workflow.
- **MCP Server Integration (`.kiro/settings/mcp.json` + `packages/mcp-server`):** Exposes `extract_legacy_ast` and `compare_single_execution` (`necrosql-mcp-server`) directly to Kiro over stdio JSON-RPC 2.0.

---

## Monorepo Architecture

| Workspace                        | Path                            | Role                                                                   |
| -------------------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| `@necrosql/ast-extractor`        | `packages/ast-extractor`        | Deterministic PL/pgSQL AST, CFG branch, `ROUND`, & EARS rule extractor |
| `@necrosql/resurrected-services` | `packages/resurrected-services` | Precision-safe `Decimal.js` + `Zod` services & shared env helper       |
| `@necrosql/pbt-verifier`         | `packages/pbt-verifier`         | `fast-check` CLI differential PBT runner against PostgreSQL 16         |
| `@necrosql/mcp-server`           | `packages/mcp-server`           | JSON-RPC 2.0 MCP server exposing NecroSQL tools to Kiro                |
| `@necrosql/dashboard`            | `apps/dashboard`                | Modular HTTP server, REST APIs, and Light Enterprise SaaS UI           |

---

## Quick Start (1-Command Docker)

```bash
git clone https://github.com/afiqxeon/necrosql.git
cd necrosql
docker compose up --build
```

Open the NecroSQL Dashboard at `http://localhost:3001`.

**Production / VPS Deployment:** Copy `.env.example` to `.env` to override `POSTGRES_PASSWORD` and `DATABASE_URL` before running `docker compose up -d --build`. PostgreSQL port `5432` stays isolated inside the internal Docker network and is never exposed to the public internet.

---

## Author

Built by **[@afiqxeon](https://github.com/afiqxeon)** for **Kiroween 2026** (Resurrection Category).

---

## License

MIT License — see [LICENSE](LICENSE).
