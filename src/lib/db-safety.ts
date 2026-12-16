const LOCAL_DB_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "postgres",
  "db",
]);

export function parseDatabaseHostname(databaseUrl: string): string {
  try {
    return new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection URL.");
  }
}

export function isLocalDatabaseUrl(databaseUrl: string): boolean {
  const hostname = parseDatabaseHostname(databaseUrl);
  return LOCAL_DB_HOSTS.has(hostname);
}

/**
 * Prevents accidental wipes of production or remote databases during demo reset scripts.
 * Requires ALLOW_DEMO_RESET="true", forbids NODE_ENV="production", and requires explicit
 * CONFIRM_DB_HOST matching the parsed URL hostname for any non-local database URL.
 */
export function assertSafeDemoReset(options: {
  databaseUrl?: string;
  allowDemoReset?: string;
  confirmDbHost?: string;
  nodeEnv?: string;
}): { hostname: string; isLocal: boolean } {
  if (!options.databaseUrl) {
    throw new Error("DATABASE_URL is required to reset the demo database.");
  }

  if (options.nodeEnv === "production") {
    throw new Error(
      "Refusing to reset demo database while NODE_ENV=production."
    );
  }

  if (options.allowDemoReset !== "true") {
    throw new Error(
      'Demo reset aborted: set ALLOW_DEMO_RESET="true" explicitly to confirm destructive database reset.'
    );
  }

  const hostname = parseDatabaseHostname(options.databaseUrl);
  const isLocal = LOCAL_DB_HOSTS.has(hostname);

  if (!isLocal && options.confirmDbHost?.toLowerCase() !== hostname) {
    throw new Error(
      `Refusing to wipe remote database host "${hostname}" without CONFIRM_DB_HOST="${hostname}".`
    );
  }

  return { hostname, isLocal };
}
