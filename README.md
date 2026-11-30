# NecroSQL

**Live Demo:** https://necro.dosan.my.id · **Category:** Kiroween 2026 · Resurrection · **Stack:** TypeScript · PostgreSQL 16 · Decimal.js · Zod · fast-check · Docker

---

**Nobody dares to rewrite 1998 SQL stored procedures.**

One wrong rounding mode and payroll is off by thousands of dollars. One missed `NULL` edge case and month-end billing crashes at 2 AM.

So those 2,000-line legacy SQL scripts sit untouched in production for decades—slow, untestable, and impossible to scale.

Everyone says, *"Just paste the SQL into an LLM and ask for TypeScript."*

**The catch?**

Native JavaScript floats turn `0.1 + 0.2` into `0.30000000000000004`. LLMs silently swap `ROUND_HALF_UP` for `ROUND_HALF_EVEN`. Traditional unit tests with 5 hand-picked examples pass—while hidden edge cases quietly corrupt financial ledgers.

**So for Kiroween 2026 (Category: Resurrection), I built NecroSQL.**

NecroSQL does not guess. It extracts a deterministic **Abstract Syntax Tree (AST) & Control-Flow Graph** from dead legacy SQL, translates every branch into **Kiro EARS Specifications**, generates precision-safe **TypeScript (`Decimal.js` + `Zod`)** microservices, and proves behavioral equivalence using **1,000+ Differential Property-Based Tests per run against Live PostgreSQL 16 (`fast-check`)**.

Zero behavioral drift. Zero silent rounding bugs.

---

## 3 Built-In 1998 Benchmarks

All three legacy PL/pgSQL procedures are auto-registered in Live PostgreSQL 16 on startup—or upload/paste your own `.sql` procedure:

| Benchmark | Domain | Core Legacy Logic |
|---|---|---|
| `legacy-corpses/payroll_1998.sql` | ERP-98 Payroll Batch | Overtime multipliers (`1.5x` / `2.0x`), progressive tax brackets, `ROUND(..., 2)` |
| `legacy-corpses/invoice_tax_1998.sql` | ERP-98 Invoice & Tax | Tiered volume discounts (`5%` / `12%`), sales tax exemption, `ROUND(..., 2)` |
| `legacy-corpses/loan_interest_1998.sql` | Bank-98 Loan Servicing | 365-day daily interest accrual, grace period, tiered late fees, `ROUND(..., 2)` |

### 2-Step Live Proof Lab

1. **Expose Bug (`1. Expose Bug: Naive Float PBT`):** Runs standard JS `number` + `Math.round` against PostgreSQL 16 and isolates a real 1-cent IEEE-754 rounding drift counterexample.
2. **Prove Fix (`2. Prove Fix: Resurrected Decimal PBT`):** Runs the `Decimal.js` (`ROUND_HALF_UP`) + `Zod` service across **1,000 randomized edge cases** and proves `100.0000%` behavioral equivalence.

---

## How Kiro Powers NecroSQL

* **Spec-Driven Resurrection (`.kiro/specs/necrosql-resurrection/requirements.md`):** Decomposes legacy procedures into formal EARS requirements before TypeScript generation.
* **Deterministic Steering Guardrails (`.kiro/steering/resurrection-guardrails.md`):** Enforces Zero-Float policy (`Decimal.js` + `ROUND_HALF_UP` + `Zod`) across all resurrected services.
* **Automated PBT Agent Hooks (`.kiro/hooks/pbt-on-resurrect.kiro.hook`):** Triggers `fast-check` differential verification against PostgreSQL 16 on changes in `packages/resurrected-services/`.
* **Custom Slash Workflow (`.kiro/prompts/resurrect-legacy.md`):** Orchestrates AST extraction, EARS synthesis, service generation, and differential PBT verification.
* **MCP Server Integration (`.kiro/settings/mcp.json` + `packages/mcp-server`):** Exposes `extract_legacy_ast`, `run_legacy_oracle`, and `run_differential_pbt` directly to Kiro over JSON-RPC.

---

## Monorepo Architecture

| Workspace | Path | Role |
|---|---|---|
| `@necrosql/ast-extractor` | `packages/ast-extractor` | Deterministic PL/pgSQL AST, CFG branch, `ROUND`, & EARS rule extractor |
| `@necrosql/resurrected-services` | `packages/resurrected-services` | Precision-safe `Decimal.js` + `Zod` services & shared env helper |
| `@necrosql/pbt-verifier` | `packages/pbt-verifier` | `fast-check` CLI differential PBT runner against PostgreSQL 16 |
| `@necrosql/mcp-server` | `packages/mcp-server` | JSON-RPC 2.0 MCP server exposing NecroSQL tools to Kiro |
| `@necrosql/dashboard` | `apps/dashboard` | Modular HTTP server, REST APIs, and Light Enterprise SaaS UI |

---

## Quick Start (1-Command Docker)

```bash
git clone https://github.com/afiqxeon/necrosql.git
cd necrosql
docker compose up --build
```

Open the **Necromancy Lab Dashboard** at http://localhost:3001.

**Production / VPS Deployment:** Copy `.env.example` to `.env` to override `POSTGRES_PASSWORD` and `DATABASE_URL` before running `docker compose up -d --build`. PostgreSQL port `5432` stays isolated inside the internal Docker network and is never exposed to the public internet.

---

## License

MIT License — see [LICENSE](LICENSE).
