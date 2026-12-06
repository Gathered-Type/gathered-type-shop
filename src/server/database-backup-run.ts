import { PassThrough, type Readable } from "node:stream";
import {
  BACKUP_TIMEOUT_MS,
  backupObjectKey,
  clientCompatible,
  errorTail,
  keysToPrune,
  pgEnvironment,
  redactSecrets,
  safeDatabaseName,
  type BackupStorage,
  type BackupTrigger,
} from "@/domain/database-backup";

export type DumpProcess = {
  stdout: Readable;
  stderr: Readable;
  kill: (signal?: NodeJS.Signals) => void;
  exited: Promise<number | null>;
};

export type BackupUpload = {
  done: () => Promise<void>;
  abort: () => Promise<void>;
  uploadId?: () => string | undefined;
};

/** Object metadata that marks a backup this run created. S3 stores the key in lowercase. */
export const BACKUP_RUN_METADATA_KEY = "backup-run-id";

export const OPERATION_DEADLINE_MS = 30_000;
export const FINALIZATION_DEADLINE_MS = 5 * 60_000;
const VERIFY_AND_WRITE_DEADLINE_MS = 90_000;

export type ObjectHead = {
  size: number | null;
  /** Run id stamped on the object. Null means this run did not prove it created the object. */
  runId: string | null;
};

/**
 * Fields for a conditional upload. `IfNoneMatch: *` is accepted by S3 and R2:
 * the store rejects the upload when the key already holds an object, so this
 * run cannot replace a backup it did not create.
 */
export function backupUploadRequest(bucket: string, key: string, runId: string) {
  return {
    Bucket: bucket,
    Key: key,
    ContentType: "application/octet-stream" as const,
    Metadata: { [BACKUP_RUN_METADATA_KEY]: runId },
    IfNoneMatch: "*",
  };
}

export type ConfiguredStorage = Extract<BackupStorage, { configured: true }>;

/** How long a failure waits for the upload promise before it deletes. */
export const UPLOAD_SETTLE_MS = 30_000;

export const LOCK_LOST_MESSAGE =
  "The backup lock connection was lost, so the backup was stopped.";

export type BackupLock = {
  /** Resolves if the lock connection fails. It never rejects. */
  lost: Promise<void>;
  release: () => Promise<void>;
};

export type AdvisoryLockClient = {
  on(event: "error" | "end", listener: (error?: unknown) => void): void;
  off(event: "error" | "end", listener: (error?: unknown) => void): void;
  release(error?: Error): void;
};

/**
 * Watch a checked-out lock client. Ownership is the connection itself: an
 * `error` or a socket close (`end`) resolves `lost` and releases the client
 * so a pool discards it. There is no `pg_locks` query. The handler never throws.
 */
export function observeLockClient(
  connection: AdvisoryLockClient,
  unlock: () => Promise<void>,
): BackupLock {
  let released = false;
  let releasing: Promise<void> | undefined;
  let resolveLost: () => void = () => undefined;
  const lost = new Promise<void>((resolve) => {
    resolveLost = resolve;
  });
  const returnClient = (error?: Error) => {
    if (released) return;
    released = true;
    try {
      connection.release(error);
    } catch {
      /* A lock error must not escape the handler. */
    } finally {
      connection.off("error", onLost);
      connection.off("end", onLost);
    }
  };
  const onLost = (error?: unknown) => {
    if (released) return;
    resolveLost();
    returnClient(error instanceof Error ? error : new Error(LOCK_LOST_MESSAGE));
  };
  try {
    connection.on("error", onLost);
  } catch {
    /* The run can still release the client if listening fails. */
  }
  try {
    connection.on("end", onLost);
  } catch {
    /* A missing close listener must not hide an error listener. */
  }
  return {
    lost,
    release() {
      return (releasing ??= (async () => {
        if (released) return;
        try {
          await settle(() => Promise.race([unlock(), lost]));
          returnClient();
        } catch (error) {
          onLost(error);
        }
      })());
    },
  };
}

export type BackupRunDeps = {
  now: () => Date;
  timeoutMs: number;
  databaseUrl: string;
  storage: ConfiguredStorage;
  tryLock: () => Promise<BackupLock | null>;
  reapStale: (timeoutMs: number) => Promise<void>;
  serverVersionNum: () => Promise<number>;
  currentDatabase: () => Promise<string>;
  retention: () => Promise<number>;
  startRun: (input: {
    trigger: BackupTrigger;
    objectKey: string | null;
    startedAt: Date;
  }) => Promise<string>;
  finishRun: (
    input: {
      id: string;
      state: "succeeded" | "failed";
      finishedAt: Date;
      bytes: number | null;
      error: string | null;
      warning: string | null;
    },
    signal: AbortSignal,
  ) => Promise<void>;
  pgDumpVersion: () => Promise<string>;
  spawnDump: (env: NodeJS.ProcessEnv) => DumpProcess;
  /** `signal` aborts the underlying storage requests for this upload. */
  startUpload: (
    body: Readable,
    key: string,
    runId: string,
    signal: AbortSignal,
  ) => BackupUpload;
  /** Null when the object is absent. Other failures reject. */
  headObject: (key: string, signal: AbortSignal) => Promise<ObjectHead | null>;
  deleteObject: (key: string, signal: AbortSignal) => Promise<void>;
  listKeys: (signal: AbortSignal) => Promise<string[]>;
  /**
   * Incomplete multipart uploads for this key.
   * `null` means the check failed and parts may remain.
   */
  incompleteParts: (key: string, signal: AbortSignal) => Promise<string[] | null>;
};

export type BackupRunResult =
  | {
      outcome: "succeeded";
      bytes: number;
      objectKey: string;
      warning: string | null;
    }
  | { outcome: "already_running" }
  | { outcome: "failed"; message: string };

function described(error: unknown) {
  return error instanceof Error ? error.message : "Backup failed";
}

/** Run one step with an abort signal and stop waiting when the deadline passes. */
async function settle<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms = OPERATION_DEADLINE_MS,
): Promise<T> {
  if (ms <= 0) throw new Error("The operation deadline passed.");
  const controller = new AbortController();
  let rejectDeadline: (error: Error) => void = () => undefined;
  const timed = new Promise<never>((_, reject) => {
    rejectDeadline = reject;
  });
  const timer = setTimeout(() => {
    rejectDeadline(new Error("The operation deadline passed."));
    controller.abort();
  }, ms);
  let task: Promise<T>;
  try {
    task = Promise.resolve(work(controller.signal));
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
  // A late rejection after the deadline must not crash the process.
  task.catch(() => undefined);
  try {
    return await Promise.race([task, timed]);
  } finally {
    clearTimeout(timer);
  }
}

export function isMissingObject(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    name?: unknown;
    code?: unknown;
    $metadata?: { httpStatusCode?: number };
  };
  const name = String(record.name ?? "");
  const code = String(record.code ?? "");
  return (
    name === "NotFound" ||
    name === "NoSuchKey" ||
    code === "NotFound" ||
    code === "NoSuchKey" ||
    record.$metadata?.httpStatusCode === 404
  );
}

function destroyBody(body: PassThrough, error: Error) {
  if (body.destroyed || body.writableEnded) return;
  body.destroy(error);
}

/**
 * One backup attempt. `pg_dump` is spawned by the caller without a shell.
 * Its stdout is piped into a body this function ends only after exit code 0,
 * so a killed dump cannot complete the upload. Nothing is written to a temp file.
 */
export async function executeBackup(
  deps: BackupRunDeps,
  trigger: BackupTrigger,
): Promise<BackupRunResult> {
  const lock = await deps.tryLock();
  if (!lock) return { outcome: "already_running" };
  const secrets = [deps.storage.secretAccessKey, deps.storage.accessKeyId];
  let runId: string | null = null;
  let finished = false;
  let uploadKey: string | null = null;
  let uploadCompleted = false;
  let dumpCompleted = false;
  let dump: DumpProcess | null = null;
  let upload: BackupUpload | null = null;
  let uploadDone: Promise<void> | null = null;
  let body: PassThrough | null = null;
  let lockFailed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const storageAbort = new AbortController();
  const lockAbort = new AbortController();
  let finalizationEndsAt = Infinity;
  const finalize = <T>(
    work: (signal: AbortSignal) => Promise<T>,
    ms = OPERATION_DEADLINE_MS,
  ) => settle(work, Math.min(ms, finalizationEndsAt - Date.now() - OPERATION_DEADLINE_MS));
  const lockLost = () => {
    lockFailed = true;
    lockAbort.abort();
    return { type: "lock" as const };
  };
  const lost = lock.lost.then(lockLost, lockLost);
  const failRecorded = async (message: string): Promise<BackupRunResult> => {
    const error = errorTail(redactSecrets(message, secrets)) || "Backup failed";
    if (runId && !finished) {
      try {
        await finalize((signal) =>
          deps.finishRun({
            id: runId!,
            state: "failed",
            finishedAt: deps.now(),
            bytes: null,
            error,
            warning: null,
          }, signal),
        );
        finished = true;
      } catch (writeError) {
        return {
          outcome: "failed",
          message:
            errorTail(
              redactSecrets(`${errorTail(described(writeError), 120)} ${error}`, secrets),
            ) || error,
        };
      }
    }
    return { outcome: "failed", message: error };
  };
  const ensureRun = async (objectKey: string | null) => {
    if (runId) return;
    runId = await deps.startRun({
      trigger,
      objectKey,
      startedAt: deps.now(),
    });
  };
  const unconfirmed = (key: string) =>
    ` Cleanup for ${key} could not be confirmed. Check the bucket.`;
  const leftBehind = (key: string) =>
    ` An object at ${key} was left in place because this run did not create it.`;
  const stillThere = (key: string) =>
    ` A partial backup object is still in the bucket at ${key} and should be removed.`;
  const kept = (key: string) =>
    ` A dump may exist at ${key}. It was kept because it could not be verified.`;
  const withUploadIds = (message: string, ids: string[] = []) => {
    const uploadId = upload?.uploadId?.() ?? ids[0];
    return uploadId ? `${message} Multipart upload ID: ${uploadId}.` : message;
  };
  const readHead = async (key: string) => {
    try {
      return await finalize((signal) => deps.headObject(key, signal));
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  };
  const partsNote = async (key: string) => {
    try {
      const parts = await finalize((signal) => deps.incompleteParts(key, signal));
      if (parts?.length)
        return withUploadIds(` Incomplete upload parts for ${key} are still in the bucket.`, parts);
      if (parts === null) return withUploadIds(unconfirmed(key));
      return "";
    } catch {
      return withUploadIds(unconfirmed(key));
    }
  };
  /**
   * Delete only an object whose metadata carries this run's id. Then look
   * again: a leftover object or leftover parts are recorded with the key.
   */
  const cleanupOwned = async (key: string, onlyEmpty: boolean) => {
    let found: ObjectHead | null;
    try {
      found = await readHead(key);
    } catch {
      return withUploadIds(unconfirmed(key));
    }
    if (found && found.runId !== runId) return `${leftBehind(key)}${await partsNote(key)}`;
    if (found) {
      if (onlyEmpty && found.size !== 0) return `${kept(key)}${await partsNote(key)}`;
      try {
        await finalize((signal) => deps.deleteObject(key, signal));
      } catch {
        return withUploadIds(unconfirmed(key));
      }
    }
    try {
      const again = await readHead(key);
      if (again && again.runId !== runId) return `${leftBehind(key)}${await partsNote(key)}`;
      if (again) return withUploadIds(onlyEmpty && again.size !== 0 ? kept(key) : stillThere(key));
    } catch {
      return withUploadIds(unconfirmed(key));
    }
    return partsNote(key);
  };
  const abandon = async (key: string, reason: Error) => {
    storageAbort.abort();
    try {
      if (dump && !dumpCompleted) dump.kill("SIGKILL");
    } catch {
      /* The dump may already have exited. */
    }
    try {
      dump?.stdout.unpipe?.(body ?? undefined);
      if (body) destroyBody(body, reason);
    } catch {
      /* Destroying the body must not hide the backup error. */
    }
    try {
      await settle(async () => {
        await Promise.allSettled([upload?.abort(), uploadDone]);
      }, UPLOAD_SETTLE_MS);
    } catch {
      return withUploadIds(
        ` The upload for ${key} did not settle. A dump or incomplete upload parts may remain.`,
      );
    }
    // S3 may have received the full dump even if its acknowledgement was lost.
    const mayHaveCompleted = dumpCompleted || uploadCompleted;
    const cleanup = await cleanupOwned(key, mayHaveCompleted);
    return cleanup || (mayHaveCompleted ? withUploadIds(kept(key)) : "");
  };
  try {
    let pgEnv: Record<string, string>;
    try {
      pgEnv = pgEnvironment(deps.databaseUrl);
    } catch (error) {
      await ensureRun(null);
      return await failRecorded(described(error));
    }
    if (pgEnv.PGPASSWORD) secrets.push(pgEnv.PGPASSWORD);
    try {
      await deps.reapStale(deps.timeoutMs);
    } catch (error) {
      await ensureRun(null);
      return await failRecorded(described(error));
    }
    if (lockFailed) {
      await ensureRun(null);
      return await failRecorded(LOCK_LOST_MESSAGE);
    }
    let versionText = "";
    try {
      versionText = await deps.pgDumpVersion();
    } catch {
      versionText = "";
    }
    let serverVersion: number;
    try {
      serverVersion = await deps.serverVersionNum();
    } catch (error) {
      await ensureRun(null);
      return await failRecorded(described(error));
    }
    const version = clientCompatible(versionText, serverVersion);
    if (!version.ok) {
      await ensureRun(null);
      return await failRecorded(version.message);
    }
    let databaseName: string;
    try {
      databaseName = await deps.currentDatabase();
    } catch (error) {
      await ensureRun(null);
      return await failRecorded(described(error));
    }
    if (!safeDatabaseName(databaseName)) {
      await ensureRun(null);
      return await failRecorded(
        "The database name cannot be used in a backup object key.",
      );
    }
    if (lockFailed) {
      await ensureRun(null);
      return await failRecorded(LOCK_LOST_MESSAGE);
    }
    const startedAt = deps.now();
    let chosenAt = startedAt;
    let objectKey = "";
    let freeKey = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (lockFailed) break;
      objectKey = backupObjectKey(
        deps.storage.prefix,
        databaseName,
        chosenAt,
      );
      try {
        const head = await settle((signal) => deps.headObject(objectKey, signal));
        // A miss is not a claim that this run may delete the key later.
        if (head == null) {
          freeKey = true;
          break;
        }
      } catch (error) {
        if (!isMissingObject(error)) {
          await ensureRun(null);
          return await failRecorded(described(error));
        }
        freeKey = true;
        break;
      }
      chosenAt = new Date(chosenAt.getTime() + 1000);
    }
    // `lockFailed` is set from a microtask. Yield so a loss during the last
    // request is visible before an upload starts.
    await Promise.resolve();
    if (lockFailed) {
      await ensureRun(null);
      return await failRecorded(LOCK_LOST_MESSAGE);
    }
    if (!freeKey) {
      await ensureRun(null);
      return await failRecorded(
        "A free backup object key was not available. Nothing was overwritten.",
      );
    }
    await ensureRun(objectKey);
    await Promise.resolve();
    if (lockFailed) return await failRecorded(LOCK_LOST_MESSAGE);
    const ownedRunId = runId;
    if (!ownedRunId) {
      return await failRecorded("The backup run was not recorded.");
    }
    dump = deps.spawnDump({ ...process.env, ...pgEnv });
    let stderr = "";
    dump.stderr.on?.("error", () => undefined);
    dump.stderr.setEncoding?.("utf8");
    dump.stderr.on("data", (chunk: string | Buffer) => {
      stderr += String(chunk);
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    dump.stdout.on?.("error", () => undefined);
    body = new PassThrough();
    body.on("error", () => undefined);
    dump.stdout.pipe(body, { end: false });
    await Promise.resolve();
    if (lockFailed) {
      try {
        dump.kill("SIGKILL");
      } catch {
        /* The dump may already have exited. */
      }
      try {
        dump.stdout.unpipe?.(body);
      } catch {
        /* Unpipe must not hide the lock error. */
      }
      return await failRecorded(LOCK_LOST_MESSAGE);
    }
    uploadKey = objectKey;
    upload = deps.startUpload(body, objectKey, ownedRunId, storageAbort.signal);
    uploadDone = upload.done();
    const uploadSignal = uploadDone.then(
      () => {
        uploadCompleted = true;
        return { type: "upload-ended" as const };
      },
      (error: unknown) => ({ type: "upload-error" as const, error }),
    );
    const timeout = new Promise<{ type: "timeout" }>((resolve) => {
      timer = setTimeout(() => resolve({ type: "timeout" }), deps.timeoutMs);
    });
    const interruption = Promise.race([timeout, lost]);
    const exited = dump.exited.then((code) => ({ type: "exit" as const, code }));
    const stop = async (message: string) => {
      if (timer) clearTimeout(timer);
      const extra = await abandon(objectKey, new Error(message));
      return failRecorded(`${message}${extra}`);
    };
    const minutes = Math.max(1, Math.round(deps.timeoutMs / 60_000));
    const timeoutMessage = `The backup exceeded the ${minutes}-minute time limit and was stopped.`;
    const first = await Promise.race([exited, interruption, uploadSignal]);
    const dumpResult = first.type === "upload-ended"
      ? await Promise.race([exited, interruption])
      : first;
    if (dumpResult.type === "timeout") return await stop(timeoutMessage);
    if (dumpResult.type === "lock" || lockFailed) return await stop(LOCK_LOST_MESSAGE);
    if (dumpResult.type === "upload-error") return await stop(described(dumpResult.error));
    if (dumpResult.code !== 0) {
      const detail =
        stderr.trim() ||
        `pg_dump exited with code ${dumpResult.code ?? "unknown"}`;
      return await stop(detail);
    }
    if (!body.destroyed && !body.writableEnded) {
      dumpCompleted = true;
      body.end();
    }
    const uploaded = await Promise.race([uploadSignal, interruption]);
    if (uploaded.type === "timeout") return await stop(timeoutMessage);
    if (uploaded.type === "lock") return await stop(LOCK_LOST_MESSAGE);
    if (uploaded.type === "upload-error") return await stop(described(uploaded.error));
    if (timer) clearTimeout(timer);
    finalizationEndsAt = Date.now() + FINALIZATION_DEADLINE_MS;

    const unverified = `The dump was uploaded but could not be verified at ${objectKey}.`;
    let head: ObjectHead | null;
    try {
      head = await finalize(
        (signal) => deps.headObject(objectKey, signal),
        VERIFY_AND_WRITE_DEADLINE_MS,
      );
    } catch (error) {
      return await failRecorded(`${errorTail(described(error), 120)} ${unverified}`);
    }
    if (!head || head.size == null || head.runId !== ownedRunId) {
      return await failRecorded(unverified);
    }
    if (head.size === 0) {
      const extra = await cleanupOwned(objectKey, true);
      return await failRecorded(
        `The backup upload completed but storage reported an empty object at ${objectKey}.${extra}`,
      );
    }
    const bytes = head.size;
    const run = ownedRunId;
    if (lockFailed) {
      return await failRecorded(
        `${LOCK_LOST_MESSAGE} The stored backup was kept at ${objectKey}.`,
      );
    }
    const success = {
      id: run,
      state: "succeeded" as const,
      finishedAt: deps.now(),
      bytes,
      error: null,
      warning: null,
    };
    const recordSuccess = () =>
      finalize((signal) => deps.finishRun(success, signal), VERIFY_AND_WRITE_DEADLINE_MS);
    try {
      await recordSuccess().catch((error: unknown) => {
        if (lockFailed) throw error;
        return recordSuccess();
      });
    } catch {
      if (lockFailed) {
        return await failRecorded(`${LOCK_LOST_MESSAGE} The stored backup was kept at ${objectKey}.`);
      }
      // A write may have committed before the connection failed. Leave it intact
      // and let the stale-run check close the row if it is still running.
      return {
        outcome: "failed",
        message: `The dump was stored at ${objectKey}, but its success could not be recorded.`,
      };
    }
    finished = true;
    await Promise.resolve();
    if (lockFailed) {
      const message = `${LOCK_LOST_MESSAGE} The stored backup was kept at ${objectKey}.`;
      try {
        await finalize((signal) =>
          deps.finishRun({
            id: run,
            state: "failed",
            finishedAt: deps.now(),
            bytes,
            error: message,
            warning: null,
          }, signal),
        );
      } catch {
        /* The object stays. Recording the lock loss may fail. */
      }
      return { outcome: "failed", message };
    }
    let warning: string | null = null;
    try {
      const retention = await finalize(() => deps.retention());
      const listed = await finalize(
        (signal) => deps.listKeys(AbortSignal.any([signal, lockAbort.signal])),
      );
      const doomed = keysToPrune(
        listed.includes(objectKey) ? listed : [...listed, objectKey],
        retention,
        deps.storage.prefix,
        databaseName,
      ).filter((key) => key !== objectKey);
      // Retention removes older backups by name. It does not look at run id,
      // or a later run could never prune an earlier one.
      for (const key of doomed) {
        if (lockFailed) throw new Error(LOCK_LOST_MESSAGE);
        await finalize((signal) => deps.deleteObject(key, AbortSignal.any([signal, lockAbort.signal])));
      }
    } catch (error) {
      warning = errorTail(redactSecrets(described(error), secrets));
    }
    if (warning) {
      try {
        await finalize((signal) =>
          deps.finishRun({
            id: run,
            state: "succeeded",
            finishedAt: deps.now(),
            bytes,
            error: null,
            warning,
          }, signal),
        );
      } catch {
        /* Success is already recorded. The warning update may fail. */
      }
    }
    return { outcome: "succeeded", bytes, objectKey, warning };
  } catch (error) {
    const extra = uploadKey
      ? uploadCompleted
        ? kept(uploadKey)
        : await abandon(
            uploadKey,
            error instanceof Error ? error : new Error(described(error)),
          )
      : "";
    try {
      return await failRecorded(`${described(error)}${extra}`);
    } catch (writeError) {
      return {
        outcome: "failed",
        message:
          errorTail(
            redactSecrets(
              `${described(error)} ${described(writeError)}`,
              secrets,
            ),
          ) || "Backup failed",
      };
    }
  } finally {
    if (timer) clearTimeout(timer);
    storageAbort.abort();
    await lock.release().catch(() => undefined);
  }
}

export const DEFAULT_BACKUP_RUN_TIMEOUT_MS = BACKUP_TIMEOUT_MS;
