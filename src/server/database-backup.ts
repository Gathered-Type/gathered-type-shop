import { spawn, type ChildProcess } from "node:child_process";
import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import installation from "@/server/installation.json";
import type { Actor } from "@/domain/types";
import {
  BACKUP_FREQUENCIES,
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_FREQUENCY,
  DEFAULT_BACKUP_RETENTION,
  MAX_BACKUP_RETENTION,
  MIN_BACKUP_RETENTION,
  PG_DUMP_ARGS,
  PG_DUMP_VERSION_ARGS,
  backupStorageFromEnv,
  scheduledBackupDue,
  type BackupFrequency,
  type BackupRunState,
  type BackupTrigger,
} from "@/domain/database-backup";
import { ShopError, requireRole } from "./auth";
import { pool } from "./db";
import {
  BACKUP_RUN_METADATA_KEY,
  FINALIZATION_DEADLINE_MS,
  OPERATION_DEADLINE_MS,
  backupUploadRequest,
  executeBackup,
  isMissingObject,
  observeLockClient,
  type BackupRunDeps,
  type BackupRunResult,
  type BackupUpload,
  type ConfiguredStorage,
  type DumpProcess,
} from "./database-backup-run";

export const DEFAULT_BACKUP_PREFIX = installation.operations.backupObjectPrefix;
const LOCK_NAME = "shop:database-backup";
const STALE_ERROR =
  "The backup did not finish before the time limit and was marked failed.";
const STALE_AFTER_MS = BACKUP_TIMEOUT_MS + FINALIZATION_DEADLINE_MS;

export type BackupActionResult =
  | BackupRunResult
  | { outcome: "not_configured"; missing: string[] };

export type BackupStatus = {
  frequency: BackupFrequency;
  retention: number;
  storageConfigured: boolean;
  missing: string[];
  running: boolean;
  due: boolean;
  nextDueAt: string | null;
  lastSuccess: { at: string; bytes: number; warning: string | null } | null;
  lastFailure: { at: string; error: string } | null;
  history: Array<{
    id: string;
    state: BackupRunState;
    trigger: BackupTrigger;
    startedAt: string;
    finishedAt: string | null;
    bytes: number | null;
    objectKey: string | null;
    error: string | null;
    warning: string | null;
  }>;
};

function storage() {
  return backupStorageFromEnv(process.env, DEFAULT_BACKUP_PREFIX);
}

function asDate(value: unknown) {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function asNumber(value: unknown) {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function asText(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

function childProcess(child: ChildProcess): DumpProcess {
  const exited = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
  const empty = () => Readable.from([]);
  return {
    stdout: child.stdout ?? empty(),
    stderr: child.stderr ?? empty(),
    kill(signal = "SIGKILL") {
      if (!child.killed) child.kill(signal);
    },
    exited,
  };
}

export function spawnPgDump(env: NodeJS.ProcessEnv): DumpProcess {
  return childProcess(
    spawn("pg_dump", [...PG_DUMP_ARGS], {
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

export async function readPgDumpVersion() {
  const child = spawn("pg_dump", [...PG_DUMP_VERSION_ARGS], {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    output += chunk;
  });
  const code = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (value) => resolve(value));
  });
  if (code !== 0 && !output.trim()) return "";
  return output;
}

async function reapStale() {
  await pool.query(
    `UPDATE shop.database_backup_runs
     SET state = 'failed',
         finished_at = started_at + ($1::text || ' milliseconds')::interval,
         error = COALESCE(error, CASE WHEN object_key IS NOT NULL
           THEN $2 || ' A dump may exist at ' || object_key || '.'
           ELSE $2 END)
     WHERE state = 'running'
       AND started_at < now() - ($1::text || ' milliseconds')::interval`,
    [String(STALE_AFTER_MS), STALE_ERROR],
  );
}

function clientFor(configured: ConfiguredStorage) {
  return new S3Client({
    region: configured.region,
    endpoint: configured.endpoint,
    credentials: {
      accessKeyId: configured.accessKeyId,
      secretAccessKey: configured.secretAccessKey,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export function startBackupUpload(
  client: S3Client,
  bucket: string,
  body: Readable,
  key: string,
  runId: string,
  signal: AbortSignal,
): BackupUpload {
  const transfer = new AbortController();
  const transferSignal = AbortSignal.any([signal, transfer.signal]);
  const uploadClient = new Proxy(client, {
    get(target, property, receiver) {
      if (property !== "send") return Reflect.get(target, property, receiver);
      return (command: Parameters<S3Client["send"]>[0]) => target.send(command, {
        abortSignal: command instanceof AbortMultipartUploadCommand
          ? AbortSignal.timeout(OPERATION_DEADLINE_MS)
          : transferSignal,
      });
    },
  });
  const upload = new Upload({
    client: uploadClient,
    // If-None-Match applies to PutObject and CompleteMultipartUpload.
    params: { ...backupUploadRequest(bucket, key, runId), Body: body },
    leavePartsOnError: false,
  });
  return {
    // Abort the actual data requests. Upload.abort() would reject done() before
    // those requests and the SDK's multipart cleanup had finished.
    done: () => upload.done().then(() => undefined),
    abort: async () => transfer.abort(),
    uploadId: () => upload.uploadId,
  };
}

async function listBackupKeys(
  client: S3Client,
  bucket: string,
  prefix: string,
  signal: AbortSignal,
) {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `${prefix}/`,
        ContinuationToken: token,
      }),
      { abortSignal: signal },
    );
    for (const item of page.Contents ?? []) if (item.Key) keys.push(item.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

function productionDeps(
  configured: ConfiguredStorage,
  databaseUrl: string,
): BackupRunDeps {
  const client = clientFor(configured);
  return {
    now: () => new Date(),
    timeoutMs: BACKUP_TIMEOUT_MS,
    databaseUrl,
    storage: configured,
    async tryLock() {
      const connection = await pool.connect();
      let acquired = false;
      const held = observeLockClient(connection, async () => {
        if (!acquired) return;
        await connection.query(
          "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
          [LOCK_NAME],
        );
      });
      try {
        const locked = await connection.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
          [LOCK_NAME],
        );
        if (!locked.rows[0]?.locked) {
          await held.release();
          return null;
        }
        acquired = true;
        return held;
      } catch (error) {
        await held.release().catch(() => undefined);
        throw error;
      }
    },
    reapStale: () => reapStale(),
    async serverVersionNum() {
      const result = await pool.query<{ version: string }>(
        "SELECT current_setting('server_version_num') AS version",
      );
      return Number(result.rows[0]?.version);
    },
    async currentDatabase() {
      const result = await pool.query<{ name: string }>(
        "SELECT current_database() AS name",
      );
      return String(result.rows[0]?.name ?? "");
    },
    async retention() {
      const result = await pool.query<{ retention: number }>(
        "SELECT retention FROM shop.database_backup_settings WHERE id = true",
      );
      return Number(result.rows[0]?.retention ?? DEFAULT_BACKUP_RETENTION);
    },
    async startRun({ trigger, objectKey, startedAt }) {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO shop.database_backup_runs
         (id, state, trigger, started_at, object_key)
         VALUES ($1, 'running', $2, $3, $4)`,
        [id, trigger, startedAt, objectKey],
      );
      return id;
    },
    async finishRun(input, signal) {
      const connection = await pool.connect();
      if (signal.aborted) {
        connection.release();
        throw signal.reason;
      }
      let released = false;
      const release = (error?: Error) => {
        if (released) return;
        released = true;
        connection.release(error);
      };
      const abort = () => release(new Error("The backup history write timed out."));
      connection.on("error", release);
      signal.addEventListener("abort", abort, { once: true });
      try {
        const result = await connection.query(
          `UPDATE shop.database_backup_runs
           SET state = $2, finished_at = $3, bytes = $4, error = $5, warning = $6
           WHERE id = $1 AND ($2 <> 'succeeded' OR state IN ('running', 'succeeded'))`,
          [input.id, input.state, input.finishedAt, input.bytes, input.error, input.warning],
        );
        if (result.rowCount !== 1)
          throw new Error("The backup run was already closed or is missing.");
      } finally {
        signal.removeEventListener("abort", abort);
        release();
        connection.off("error", release);
      }
    },
    pgDumpVersion: readPgDumpVersion,
    spawnDump: spawnPgDump,
    startUpload: (body, key, runId, signal) =>
      startBackupUpload(client, configured.bucket, body, key, runId, signal),
    async headObject(key, signal) {
      try {
        const head = await client.send(
          new HeadObjectCommand({ Bucket: configured.bucket, Key: key }),
          { abortSignal: signal },
        );
        return {
          size: asNumber(head.ContentLength),
          runId: head.Metadata?.[BACKUP_RUN_METADATA_KEY] ?? null,
        };
      } catch (error) {
        if (isMissingObject(error)) return null;
        throw error;
      }
    },
    async deleteObject(key, signal) {
      await client.send(
        new DeleteObjectCommand({ Bucket: configured.bucket, Key: key }),
        { abortSignal: signal },
      );
    },
    listKeys: (signal) =>
      listBackupKeys(client, configured.bucket, configured.prefix, signal),
    async incompleteParts(key, signal) {
      try {
        const ids: string[] = [];
        let keyMarker: string | undefined;
        let uploadIdMarker: string | undefined;
        do {
          const listed = await client.send(
            new ListMultipartUploadsCommand({
              Bucket: configured.bucket,
              Prefix: key,
              KeyMarker: keyMarker,
              UploadIdMarker: uploadIdMarker,
            }),
            { abortSignal: signal },
          );
          for (const item of listed.Uploads ?? []) {
            if (item.Key !== key) continue;
            if (!item.UploadId) return null;
            ids.push(item.UploadId);
          }
          if (!listed.IsTruncated) return ids;
          if (!listed.NextKeyMarker && !listed.NextUploadIdMarker) return null;
          keyMarker = listed.NextKeyMarker;
          uploadIdMarker = listed.NextUploadIdMarker;
        } while (keyMarker || uploadIdMarker);
        return ids;
      } catch (error) {
        return null;
      }
    },
  };
}

async function dueInputs() {
  await reapStale();
  const result = await pool.query(
    `SELECT s.frequency, s.retention,
            success.finished_at AS last_success,
            failure.finished_at AS last_scheduled_failure,
            live.started_at AS live_running
     FROM shop.database_backup_settings s
     LEFT JOIN LATERAL (
       SELECT finished_at FROM shop.database_backup_runs
       WHERE state = 'succeeded'
       ORDER BY finished_at DESC
       LIMIT 1
     ) success ON true
     LEFT JOIN LATERAL (
       SELECT finished_at FROM shop.database_backup_runs
       WHERE state = 'failed' AND trigger = 'schedule' AND finished_at IS NOT NULL
       ORDER BY finished_at DESC
       LIMIT 1
     ) failure ON true
     LEFT JOIN LATERAL (
       SELECT started_at FROM shop.database_backup_runs
       WHERE state = 'running'
         AND started_at >= now() - ($1::text || ' milliseconds')::interval
       LIMIT 1
     ) live ON true
     WHERE s.id = true`,
    [String(STALE_AFTER_MS)],
  );
  return result.rows[0] as
    | {
        frequency: BackupFrequency;
        retention: number;
        last_success: Date | null;
        last_scheduled_failure: Date | null;
        live_running: Date | null;
      }
    | undefined;
}

export async function runBackup(
  trigger: BackupTrigger,
): Promise<BackupActionResult> {
  const configured = storage();
  if (!configured.configured)
    return { outcome: "not_configured", missing: configured.missing };
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl)
    return {
      outcome: "failed",
      message: "DATABASE_URL is not set, so the backup did not start.",
    };
  return executeBackup(productionDeps(configured, databaseUrl), trigger);
}

let inflight: Promise<void> | null = null;

/** Cheap check used by the existing job runner. It never throws into that runner. */
export function considerScheduledBackup() {
  if (inflight) return;
  inflight = (async () => {
    try {
      const configured = storage();
      if (!configured.configured) return;
      const row = await dueInputs();
      if (!row || row.live_running) return;
      const frequency = BACKUP_FREQUENCIES.includes(row.frequency)
        ? row.frequency
        : DEFAULT_BACKUP_FREQUENCY;
      const decision = scheduledBackupDue({
        frequency,
        now: new Date(),
        storageConfigured: true,
        lastSuccessAt: asDate(row.last_success),
        lastScheduledFailureAt: asDate(row.last_scheduled_failure),
      });
      if (!decision.due) return;
      await runBackup("schedule");
    } catch {
      /* A broken backup must not stop the shop, its health checks or its other jobs. */
    }
  })().finally(() => {
    inflight = null;
  });
}

export function settleScheduledBackup() {
  return inflight ?? Promise.resolve();
}

function admin(actor: Actor) {
  requireRole(actor, ["admin"]);
}

function missingBackupTable(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "42P01"
  );
}

function asBackupUnavailable(error: unknown): never {
  if (missingBackupTable(error))
    throw new ShopError(
      "Backup settings are not available. Apply the latest migrations.",
      503,
      "backup_unavailable",
    );
  throw error;
}

export async function readDatabaseBackupSettings(
  actor: Actor,
): Promise<BackupStatus> {
  admin(actor);
  const configured = storage();
  try {
    await reapStale();
  } catch {
    /* The status response still explains a missing migration below. */
  }
  const settings = await pool
    .query(
      "SELECT frequency, retention FROM shop.database_backup_settings WHERE id = true",
    )
    .catch(asBackupUnavailable);
  const saved = settings.rows[0] as
    | { frequency: BackupFrequency; retention: number }
    | undefined;
  if (!saved)
    throw new ShopError(
      "Backup settings are not available. Apply the latest migrations.",
      503,
      "backup_unavailable",
    );
  const frequency = BACKUP_FREQUENCIES.includes(saved.frequency)
    ? saved.frequency
    : DEFAULT_BACKUP_FREQUENCY;
  const retention = Number(saved.retention) || DEFAULT_BACKUP_RETENTION;
  const [success, failure, running, history] = await Promise.all([
    pool.query(
      `SELECT finished_at, bytes, warning FROM shop.database_backup_runs
       WHERE state = 'succeeded'
       ORDER BY finished_at DESC
       LIMIT 1`,
    ),
    pool.query(
      `SELECT finished_at, error FROM shop.database_backup_runs
       WHERE state = 'failed' AND finished_at IS NOT NULL
       ORDER BY finished_at DESC
       LIMIT 1`,
    ),
    pool.query(
      `SELECT id FROM shop.database_backup_runs
       WHERE state = 'running'
         AND started_at >= now() - ($1::text || ' milliseconds')::interval
       LIMIT 1`,
      [String(STALE_AFTER_MS)],
    ),
    pool.query(
      `SELECT id, state, trigger, started_at, finished_at, bytes, object_key, error, warning
       FROM shop.database_backup_runs
       ORDER BY started_at DESC
       LIMIT 10`,
    ),
  ]).catch(asBackupUnavailable);
  const successRow = success.rows[0] as
    | { finished_at: Date; bytes: string | number; warning: string | null }
    | undefined;
  const failureRow = failure.rows[0] as
    | { finished_at: Date; error: string | null }
    | undefined;
  const scheduledFailure = await pool
    .query(
      `SELECT finished_at FROM shop.database_backup_runs
       WHERE state = 'failed' AND trigger = 'schedule' AND finished_at IS NOT NULL
       ORDER BY finished_at DESC
       LIMIT 1`,
    )
    .catch(asBackupUnavailable);
  const decision = scheduledBackupDue({
    frequency,
    now: new Date(),
    storageConfigured: configured.configured,
    lastSuccessAt: asDate(successRow?.finished_at),
    lastScheduledFailureAt: asDate(
      (scheduledFailure.rows[0] as { finished_at?: Date } | undefined)
        ?.finished_at,
    ),
  });
  const live = Boolean(running.rows[0]);
  return {
    frequency,
    retention,
    storageConfigured: configured.configured,
    missing: configured.configured ? [] : configured.missing,
    running: live,
    due: configured.configured && !live && decision.due,
    nextDueAt:
      configured.configured && decision.nextDueAt
        ? decision.nextDueAt.toISOString()
        : null,
    lastSuccess: successRow
      ? {
          at: new Date(successRow.finished_at).toISOString(),
          bytes: asNumber(successRow.bytes) ?? 0,
          warning: asText(successRow.warning),
        }
      : null,
    lastFailure: failureRow
      ? {
          at: new Date(failureRow.finished_at).toISOString(),
          error: failureRow.error || "The backup failed.",
        }
      : null,
    history: (
      history.rows as Array<{
        id: string;
        state: BackupRunState;
        trigger: BackupTrigger;
        started_at: Date;
        finished_at: Date | null;
        bytes: string | number | null;
        object_key: string | null;
        error: string | null;
        warning: string | null;
      }>
    ).map((row) => ({
      id: String(row.id),
      state: row.state,
      trigger: row.trigger,
      startedAt: new Date(row.started_at).toISOString(),
      finishedAt: row.finished_at
        ? new Date(row.finished_at).toISOString()
        : null,
      bytes: asNumber(row.bytes),
      objectKey: asText(row.object_key),
      error: asText(row.error),
      warning: asText(row.warning),
    })),
  };
}

export async function saveDatabaseBackupSettings(
  actor: Actor,
  input: { frequency: BackupFrequency; retention: number },
) {
  admin(actor);
  if (!BACKUP_FREQUENCIES.includes(input.frequency))
    throw new ShopError(
      "Choose off, daily, weekly or monthly.",
      400,
      "validation",
    );
  if (
    !Number.isInteger(input.retention) ||
    input.retention < MIN_BACKUP_RETENTION ||
    input.retention > MAX_BACKUP_RETENTION
  )
    throw new ShopError(
      "Keep between 1 and 365 backups.",
      400,
      "validation",
    );
  const updated = await pool
    .query(
      `UPDATE shop.database_backup_settings
       SET frequency = $1, retention = $2, updated_at = now()
       WHERE id = true`,
      [input.frequency, input.retention],
    )
    .catch(asBackupUnavailable);
  if (updated.rowCount !== 1)
    throw new ShopError(
      "Backup settings are not available. Apply the latest migrations.",
      503,
      "backup_unavailable",
    );
  return readDatabaseBackupSettings(actor);
}

export async function runDatabaseBackup(actor: Actor) {
  admin(actor);
  const result = await runBackup("manual");
  return { result, status: await readDatabaseBackupSettings(actor) };
}
