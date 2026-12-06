// Pure backup rules. No process, network, database or credential lookup.

export const BACKUP_FREQUENCIES = ["off", "daily", "weekly", "monthly"] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];
export type BackupTrigger = "schedule" | "manual";
export type BackupRunState = "running" | "succeeded" | "failed";

export const DEFAULT_BACKUP_FREQUENCY: BackupFrequency = "monthly";
export const DEFAULT_BACKUP_RETENTION = 12;
export const BACKUP_TIMEOUT_MS = 60 * 60 * 1000;
export const SCHEDULED_FAILURE_WAIT_MS = 6 * 60 * 60 * 1000;
export const MIN_BACKUP_RETENTION = 1;
export const MAX_BACKUP_RETENTION = 365;

export const REQUIRED_BACKUP_ENV = [
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

export const PG_DUMP_ARGS = [
  "--format=custom",
  "--no-owner",
  "--no-privileges",
] as const;
export const PG_DUMP_VERSION_ARGS = ["--version"] as const;

export type BackupStorage =
  | { configured: false; missing: string[] }
  | {
      configured: true;
      endpoint: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
      region: string;
      prefix: string;
    };

function filled(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "";
}

/** A backup can run only when every required variable is set. Media buckets are never a fallback. */
export function backupStorageFromEnv(
  env: Record<string, string | undefined>,
  defaultPrefix: string,
): BackupStorage {
  const missing = REQUIRED_BACKUP_ENV.filter((name) => !filled(env[name]));
  if (missing.length) return { configured: false, missing: [...missing] };
  const prefix = (filled(env.BACKUP_S3_PREFIX) || defaultPrefix).replace(
    /^\/+|\/+$/g,
    "",
  );
  // An empty or unusual prefix would make retention look outside this app's folder.
  if (
    !prefix ||
    prefix.includes("..") ||
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(prefix)
  )
    return { configured: false, missing: ["BACKUP_S3_PREFIX"] };
  return {
    configured: true,
    endpoint: filled(env.BACKUP_S3_ENDPOINT),
    bucket: filled(env.BACKUP_S3_BUCKET),
    accessKeyId: filled(env.BACKUP_S3_ACCESS_KEY_ID),
    secretAccessKey: filled(env.BACKUP_S3_SECRET_ACCESS_KEY),
    region: filled(env.BACKUP_S3_REGION) || "auto",
    prefix,
  };
}

export function utcBackupStamp(at: Date) {
  return at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function backupObjectKey(
  prefix: string,
  databaseName: string,
  at: Date,
) {
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
  return `${cleanPrefix}/${databaseName}-${utcBackupStamp(at)}.dump`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function backupKeyPattern(prefix: string, databaseName: string) {
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
  return new RegExp(
    `^${escapeRegExp(cleanPrefix)}/${escapeRegExp(databaseName)}-\\d{8}T\\d{6}Z\\.dump$`,
  );
}

/** Oldest matching backup keys beyond `retention`. Keys that do not match are never selected. */
export function keysToPrune(
  keys: readonly string[],
  retention: number,
  prefix: string,
  databaseName: string,
) {
  const pattern = backupKeyPattern(prefix, databaseName);
  const matched = keys.filter((key) => pattern.test(key)).sort();
  const extra = matched.length - retention;
  if (extra <= 0) return [];
  return matched.slice(0, extra);
}

export function addCalendarMonths(date: Date, months: number) {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      monthIndex,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

export function backupIntervalEnd(
  frequency: Exclude<BackupFrequency, "off">,
  lastSuccess: Date,
) {
  if (frequency === "daily") return new Date(lastSuccess.getTime() + 86_400_000);
  if (frequency === "weekly")
    return new Date(lastSuccess.getTime() + 7 * 86_400_000);
  return addCalendarMonths(lastSuccess, 1);
}

export type DueInput = {
  frequency: BackupFrequency;
  now: Date;
  storageConfigured: boolean;
  lastSuccessAt: Date | null;
  lastScheduledFailureAt: Date | null;
};

export function scheduledBackupDue(input: DueInput): {
  due: boolean;
  nextDueAt: Date | null;
} {
  if (!input.storageConfigured || input.frequency === "off")
    return { due: false, nextDueAt: null };
  let next = input.lastSuccessAt
    ? backupIntervalEnd(input.frequency, input.lastSuccessAt)
    : new Date(input.now.getTime());
  if (input.lastScheduledFailureAt) {
    const afterFailure = new Date(
      input.lastScheduledFailureAt.getTime() + SCHEDULED_FAILURE_WAIT_MS,
    );
    if (afterFailure > next) next = afterFailure;
  }
  return { due: input.now.getTime() >= next.getTime(), nextDueAt: next };
}

export function pgDumpMajor(versionText: string) {
  const match = /(?:PostgreSQL\)\s+)?(\d+)\.\d+/.exec(versionText);
  if (!match) return null;
  const major = Number(match[1]);
  return Number.isInteger(major) ? major : null;
}

export function serverMajor(serverVersionNum: number) {
  if (!Number.isInteger(serverVersionNum) || serverVersionNum < 10_000)
    return null;
  return Math.floor(serverVersionNum / 10_000);
}

export function clientCompatible(
  clientVersionText: string,
  serverVersionNum: number,
):
  | { ok: true; clientMajor: number; serverMajor: number }
  | { ok: false; message: string } {
  const server = serverMajor(serverVersionNum);
  const serverLabel = server ?? "the server";
  if (!clientVersionText.trim())
    return {
      ok: false,
      message: `pg_dump is not installed. Install PostgreSQL client ${serverLabel} or newer before backing up.`,
    };
  if (server == null)
    return {
      ok: false,
      message:
        "Could not read the PostgreSQL server version, so the backup did not start.",
    };
  const client = pgDumpMajor(clientVersionText);
  if (client == null || client < server)
    return {
      ok: false,
      message: `pg_dump is ${client == null ? "an unrecognized version" : `PostgreSQL ${client}`} and the server is PostgreSQL ${server}. Install PostgreSQL client ${server} or newer.`,
    };
  return { ok: true, clientMajor: client, serverMajor: server };
}

export function redactSecrets(text: string, secrets: readonly string[]) {
  let out = text;
  const unique = [...new Set(secrets.filter((secret) => secret.length >= 3))];
  unique.sort((a, b) => b.length - a.length);
  for (const secret of unique) out = out.split(secret).join("[redacted]");
  out = out.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^:\s/]+):([^@\s/]+)@/gi,
    "$1[redacted]:[redacted]@",
  );
  out = out.replace(
    /\b(PGPASSWORD|BACKUP_S3_SECRET_ACCESS_KEY|BACKUP_S3_ACCESS_KEY_ID)=([^\s]+)/g,
    "$1=[redacted]",
  );
  return out;
}

export function errorTail(text: string, max = 500) {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(-max);
}

/** Libpq environment for pg_dump. The password is only returned in `PGPASSWORD`. */
export function pgEnvironment(databaseUrl: string): Record<string, string> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL URL.");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:")
    throw new Error("DATABASE_URL must be a PostgreSQL URL.");
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database) throw new Error("DATABASE_URL is missing a database name.");
  const host = decodeURIComponent(url.hostname || url.searchParams.get("host") || "");
  if (!host) throw new Error("DATABASE_URL is missing a database host.");
  const env: Record<string, string> = {
    PGHOST: host,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: database,
  };
  const ssl = url.searchParams.get("sslmode");
  if (ssl) env.PGSSLMODE = ssl;
  return env;
}

export function safeDatabaseName(name: string) {
  return /^[A-Za-z0-9_-]+$/.test(name);
}
