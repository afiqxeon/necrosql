/**
 * Reads DATABASE_URL from environment variables without hardcoded credential fallbacks.
 * Docker Compose injects DATABASE_URL automatically; for local runs outside Docker,
 * copy .env.example to .env and export DATABASE_URL.
 */
export function getRequiredDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL environment variable is required (see .env.example).",
    );
  }
  return url;
}
