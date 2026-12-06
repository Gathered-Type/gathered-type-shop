import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackupRunDeps } from "@/server/database-backup-run";
import {
  BACKUP_RUN_METADATA_KEY,
  backupUploadRequest,
  executeBackup,
  LOCK_LOST_MESSAGE,
  observeLockClient,
  OPERATION_DEADLINE_MS,
  UPLOAD_SETTLE_MS,
} from "@/server/database-backup-run";
import { startBackupUpload } from "@/server/database-backup";

const storage = {
  configured: true as const,
  endpoint: "https://example.r2.cloudflarestorage.com",
  bucket: "backups",
  accessKeyId: "backup-access",
  secretAccessKey: "backup-secret",
  region: "auto",
  prefix: "sample-shop",
};
const databaseUrl = "postgres://shop:secret-db-pass@127.0.0.1:5432/shop";
const objectKey = "sample-shop/shop-20370405T140309Z.dump";

afterEach(() => vi.useRealTimers());

function dump(exitCode: number, stderrText = "", bytes = Buffer.from("dump")) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let killed = false;
  let release: (code: number | null) => void = () => undefined;
  const exited = new Promise<number | null>((resolve) => {
    release = resolve;
  });
  queueMicrotask(() => {
    if (killed) return;
    stderr.end(stderrText);
    stdout.end(exitCode === 0 ? bytes : Buffer.from("partial"), () => {
      if (!killed) release(exitCode);
    });
  });
  return {
    stdout,
    stderr,
    kill() {
      if (killed) return;
      killed = true;
      stdout.destroy();
      stderr.destroy();
      release(null);
    },
    exited,
    wasKilled: () => killed,
  };
}

function harness(partial: Partial<BackupRunDeps> = {}) {
  const deleted: string[] = [];
  const present = new Set<string>();
  const owners = new Map<string, string>();
  const signals: AbortSignal[] = [];
  const finished: Array<{ state: string; error: string | null; warning: string | null; bytes: number | null }> = [];
  let spawned = 0;
  let aborted = 0;
  let uploadCompleted = false;
  let seenPassword = "";
  const note = (signal: AbortSignal) => {
    signals.push(signal);
  };
  const deps: BackupRunDeps = {
    now: () => new Date("2037-04-05T14:03:09.000Z"),
    timeoutMs: 60_000,
    databaseUrl,
    storage,
    tryLock: async () => ({
      lost: new Promise<void>(() => undefined),
      release: async () => undefined,
    }),
    reapStale: async () => undefined,
    serverVersionNum: async () => 170005,
    currentDatabase: async () => "shop",
    retention: async () => 1,
    startRun: async () => "run-1",
    finishRun: async (input) => {
      finished.push({
        state: input.state,
        error: input.error,
        warning: input.warning,
        bytes: input.bytes,
      });
    },
    pgDumpVersion: async () => "pg_dump (PostgreSQL) 17.5",
    spawnDump(env) {
      spawned += 1;
      seenPassword = String(env.PGPASSWORD ?? "");
      return dump(0);
    },
    startUpload(body, key, runId, signal) {
      note(signal);
      return {
        done: () =>
          new Promise<void>((resolve, reject) => {
            body.on("end", () => {
              present.add(key);
              owners.set(key, runId);
              uploadCompleted = true;
              resolve();
            });
            body.on("error", (error) => {
              reject(error instanceof Error ? error : new Error("upload failed"));
            });
            body.resume();
          }),
        abort: async () => {
          aborted += 1;
        },
      };
    },
    headObject: async (key, signal) => {
      note(signal);
      return present.has(key) && !deleted.includes(key)
        ? { size: 4, runId: owners.get(key) ?? "run-1" }
        : null;
    },
    deleteObject: async (key, signal) => {
      note(signal);
      deleted.push(key);
    },
    listKeys: async (signal) => {
      note(signal);
      return [
        "sample-shop/shop-20260101T000000Z.dump",
        "sample-shop/shop-20370405T140309Z.dump",
        "sample-shop/readme.txt",
        "public-media/photo.jpg",
      ];
    },
    incompleteParts: async (_key, signal) => {
      note(signal);
      return [];
    },
    ...partial,
  };
  return {
    deps,
    deleted: () => deleted,
    finished: () => finished,
    spawned: () => spawned,
    aborted: () => aborted,
    uploadCompleted: () => uploadCompleted,
    password: () => seenPassword,
    present,
    signals: () => signals,
  };
}

describe("database backup runs", () => {
  it("aborts real SDK data requests and waits for its multipart abort request", async () => {
    const transfer = new AbortController();
    let partStarted!: () => void;
    const started = new Promise<void>((resolve) => { partStarted = resolve; });
    let completeCleanup!: () => void;
    let cleanupStarted!: () => void;
    const cleaning = new Promise<void>((resolve) => { cleanupStarted = resolve; });
    const cleanup = new Promise<void>((resolve) => { completeCleanup = resolve; });
    const methods: string[] = [];
    const client = new S3Client({
      endpoint: "http://127.0.0.1:9000",
      region: "us-east-1",
      credentials: { accessKeyId: "local-test-key", secretAccessKey: "local-test-secret" },
      requestHandler: {
        async handle(request: { method: string }, options?: { abortSignal?: AbortSignal }) {
          const signal = options?.abortSignal;
          if (!signal) {
            partStarted();
            cleanupStarted();
            throw new Error("The SDK request has no abort signal");
          }
          methods.push(request.method);
          if (request.method === "POST") {
            return {
              response: {
                statusCode: 200,
                headers: {},
                body: Readable.from(["<InitiateMultipartUploadResult><UploadId>test-upload-id</UploadId></InitiateMultipartUploadResult>"]),
              },
            };
          }
          if (request.method === "PUT") {
            await new Promise<void>((_resolve, reject) => {
              const rejectAbort = () => reject(Object.assign(new Error("transfer aborted"), { name: "AbortError" }));
              if (signal.aborted) rejectAbort();
              else signal.addEventListener("abort", rejectAbort, { once: true });
              partStarted();
            });
          }
          expect(request.method).toBe("DELETE");
          expect(signal.aborted).toBe(false);
          cleanupStarted();
          await cleanup;
          return { response: { statusCode: 204, headers: {} } };
        },
      },
    });
    try {
      const body = Readable.from([Buffer.alloc(5 * 1024 * 1024 + 1)]);
      const upload = startBackupUpload(client, "backups", body, objectKey, "run-1", transfer.signal);
      let settled = false;
      const done = upload.done().then(
        () => { settled = true; return null; },
        (error: unknown) => { settled = true; return error; },
      );
      await started;
      transfer.abort();
      await cleaning;
      expect(settled).toBe(false);
      expect(upload.uploadId?.()).toBe("test-upload-id");
      completeCleanup();
      expect(await done).toMatchObject({ name: "AbortError" });
      expect(methods).toEqual(expect.arrayContaining(["POST", "PUT", "DELETE"]));
    } finally {
      completeCleanup();
      client.destroy();
    }
  });

  it("verifies a healthy upload even when HEAD takes longer than 30 seconds", async () => {
    vi.useFakeTimers();
    const run = harness({
      timeoutMs: 1_000,
      headObject: async () => {
        if (!run.uploadCompleted()) return null;
        await new Promise((resolve) => setTimeout(resolve, 35_000));
        return { size: 4, runId: "run-1" };
      },
    });
    const pending = executeBackup(run.deps, "schedule");
    await vi.advanceTimersByTimeAsync(36_000);
    expect(await pending).toMatchObject({ outcome: "succeeded", objectKey });
    expect(run.deleted()).not.toContain(objectKey);
  });

  it("records success when the history write takes longer than 30 seconds", async () => {
    vi.useFakeTimers();
    const run = harness();
    const write = run.deps.finishRun;
    run.deps.finishRun = async (input, signal) => {
      await new Promise((resolve) => setTimeout(resolve, 35_000));
      await write(input, signal);
    };
    const pending = executeBackup(run.deps, "schedule");
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await pending).toMatchObject({ outcome: "succeeded", objectKey });
    expect(run.finished().map(({ state }) => state)).toEqual(["succeeded"]);
  });

  it("retries a success write that runs past its deadline", async () => {
    vi.useFakeTimers();
    const run = harness();
    const write = run.deps.finishRun;
    const attempts: AbortSignal[] = [];
    run.deps.finishRun = async (input, signal) => {
      attempts.push(signal);
      if (attempts.length === 1) {
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      await write(input, signal);
    };
    const pending = executeBackup(run.deps, "schedule");
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await pending).toMatchObject({ outcome: "succeeded", objectKey });
    expect(attempts.map(({ aborted }) => aborted)).toEqual([true, false]);
    expect(run.finished().map(({ state }) => state)).toEqual(["succeeded"]);
  });

  it("allows a healthy upload to run longer than 30 seconds", async () => {
    vi.useFakeTimers();
    const run = harness();
    const start = run.deps.startUpload;
    run.deps.startUpload = (...args) => {
      const upload = start(...args);
      return {
        ...upload,
        done: async () => {
          await upload.done();
          await new Promise((resolve) => setTimeout(resolve, 35_000));
          expect(args[3].aborted).toBe(false);
        },
      };
    };
    const pending = executeBackup(run.deps, "schedule");
    await vi.advanceTimersByTimeAsync(36_000);
    expect(await pending).toMatchObject({ outcome: "succeeded", objectKey });
  });

  it.each(["timeout", "lock loss"] as const)(
    "aborts the pending upload after pg_dump exits on %s",
    async (cause) => {
      vi.useFakeTimers();
      let loseLock!: () => void;
      let settleUpload!: () => void;
      let transferSignal!: AbortSignal;
      let eof = false;
      const run = harness({
        timeoutMs: 1_000,
        tryLock: async () => ({
          lost: new Promise<void>((resolve) => { loseLock = resolve; }),
          release: async () => undefined,
        }),
        startUpload(body, _key, _id, signal) {
          transferSignal = signal;
          const pending = new Promise<void>((resolve) => { settleUpload = resolve; });
          body.on("end", () => { eof = true; });
          body.resume();
          return {
            done: () => pending,
            abort: async () => undefined,
            uploadId: () => "known-upload-id",
          };
        },
      });
      const pending = executeBackup(run.deps, "schedule");
      await vi.advanceTimersByTimeAsync(10);
      expect(eof).toBe(true);
      if (cause === "lock loss") loseLock();
      await vi.advanceTimersByTimeAsync(1_000 + UPLOAD_SETTLE_MS);
      // Release the fake request even if a regression caused the run to wait for it.
      settleUpload();
      expect(transferSignal.aborted).toBe(true);
      const result = await pending;
      expect(result).toMatchObject({ outcome: "failed" });
      if (result.outcome !== "failed") throw new Error("Expected a failed run");
      expect(result.message).toContain(objectKey);
      expect(result.message).toContain("known-upload-id");
      expect(result.message).toMatch(cause === "timeout" ? /time limit/ : /lock connection was lost/);
      expect(run.deleted()).toEqual([]);
    },
  );
  it("streams a successful dump and prunes only older backup keys", async () => {
    const run = harness();
    const result = await executeBackup(run.deps, "schedule");
    expect(result).toMatchObject({
      outcome: "succeeded",
      bytes: 4,
      objectKey: "sample-shop/shop-20370405T140309Z.dump",
      warning: null,
    });
    expect(run.password()).toBe("secret-db-pass");
    expect(run.signals().length).toBeGreaterThan(0);
    expect(run.signals().every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(run.deleted()).toEqual(["sample-shop/shop-20260101T000000Z.dump"]);
    expect(run.finished()).toEqual([
      { state: "succeeded", error: null, warning: null, bytes: 4 },
    ]);
  });

  it("records a non-zero pg_dump exit without keeping a partial object", async () => {
    const child = dump(1, "password authentication failed for secret-db-pass");
    const run = harness({
      spawnDump: (env) => {
        expect(env.PGPASSWORD).toBe("secret-db-pass");
        expect(JSON.stringify(process.argv)).not.toContain("secret-db-pass");
        return child;
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.message).not.toContain("secret-db-pass");
      expect(result.message).toContain("[redacted]");
    }
    expect(run.aborted()).toBeGreaterThan(0);
    expect(run.uploadCompleted()).toBe(false);
    expect(run.deleted()).toEqual([]);
    expect(run.finished()[0]?.state).toBe("failed");
    if (result.outcome === "failed")
      expect(result.message).not.toMatch(/still in the bucket/);
  });

  it("fails the run when the upload fails", async () => {
    let killed = false;
    const run = harness({
      spawnDump: () => ({
        ...dump(0),
        kill() {
          killed = true;
        },
      }),
      startUpload: () => ({
        done: () => Promise.reject(new Error("upload failed backup-secret")),
        abort: async () => undefined,
      }),
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(result).toMatchObject({ outcome: "failed" });
    if (result.outcome === "failed")
      expect(result.message).not.toContain("backup-secret");
    expect(killed).toBe(true);
    expect(run.deleted()).toEqual([]);
  });

  it("keeps a full dump when storage loses the upload acknowledgement", async () => {
    let stored = false;
    const run = harness({
      startUpload(body) {
        const done = new Promise<void>((_resolve, reject) => {
          body.once("end", () => {
            stored = true;
            reject(new Error("Connection closed before upload acknowledgement"));
          });
          body.resume();
        });
        return { done: () => done, abort: async () => undefined };
      },
      headObject: async () => stored ? { size: 4, runId: "run-1" } : null,
    });
    const result = await executeBackup(run.deps, "manual");
    expect(result).toMatchObject({ outcome: "failed", message: expect.stringContaining(objectKey) });
    expect(run.deleted()).toEqual([]);
  });

  it("rejects an empty stored object", async () => {
    let checks = 0;
    const run = harness({
      headObject: async () => {
        checks += 1;
        if (checks === 1) return null;
        if (checks === 2) return { size: 0, runId: "run-1" };
        if (checks === 3) return { size: 0, runId: "run-1" };
        return null;
      },
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(result).toMatchObject({ outcome: "failed" });
    if (result.outcome === "failed") expect(result.message).toMatch(/empty/);
    expect(run.deleted()).toContain("sample-shop/shop-20370405T140309Z.dump");
    expect(run.finished()[0]?.state).toBe("failed");
  });

  it.each(["error", "missing", "timeout"] as const)(
    "keeps an uploaded object when verification returns %s",
    async (failure) => {
      vi.useFakeTimers();
      let checks = 0;
      const run = harness({
        headObject: async () => {
          checks += 1;
          if (checks === 1) return null;
          if (checks > 2) return { size: 4, runId: "run-1" };
          if (failure === "error") throw new Error("head failed backup-secret");
          if (failure === "missing") return null;
          return new Promise(() => undefined);
        },
      });
      const pending = executeBackup(run.deps, "manual");
      await vi.advanceTimersByTimeAsync(100_000);
      const result = await pending;
      expect(result).toMatchObject({ outcome: "failed" });
      if (result.outcome !== "failed") throw new Error("Expected a failed run");
      expect(result.message).not.toContain("backup-secret");
      expect(result.message).toContain(objectKey);
      expect(result.message).toMatch(/uploaded but could not be verified/);
      expect(checks).toBe(2);
      expect(run.deleted()).toEqual([]);
      expect(run.finished()[0]).toMatchObject({ state: "failed", error: result.message });
    },
  );

  it("keeps the object if cleanup observes a non-empty dump after an empty HEAD", async () => {
    let checks = 0;
    const run = harness({
      headObject: async () => {
        checks += 1;
        if (checks === 1) return null;
        return { size: checks === 2 ? 0 : 4, runId: "run-1" };
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(result).toMatchObject({ outcome: "failed", message: expect.stringContaining(objectKey) });
    expect(run.deleted()).toEqual([]);
  });

  it("stops a dump that exceeds the time limit", async () => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let killed = false;
    let release: (code: number | null) => void = () => undefined;
    const run = harness({
      timeoutMs: 20,
      spawnDump: () => ({
        stdout,
        stderr,
        kill() {
          killed = true;
          stdout.end();
          release(null);
        },
        exited: new Promise<number | null>((resolve) => {
          release = resolve;
        }),
      }),
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(killed).toBe(true);
    expect(run.aborted()).toBeGreaterThan(0);
    expect(run.uploadCompleted()).toBe(false);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.message).toMatch(/time limit/);
    expect(run.deleted()).toEqual([]);
  });

  it("does nothing when a backup is already running", async () => {
    const run = harness({ tryLock: async () => null });
    const result = await executeBackup(run.deps, "manual");
    expect(result).toEqual({ outcome: "already_running" });
    expect(run.spawned()).toBe(0);
    expect(run.finished()).toEqual([]);
    expect(run.deleted()).toEqual([]);
  });

  it("records a warning when retention cleanup fails and still keeps the backup", async () => {
    const run = harness({
      listKeys: async () => {
        throw new Error("list failed backup-secret");
      },
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(result).toMatchObject({ outcome: "succeeded" });
    if (result.outcome === "succeeded") {
      expect(result.warning).toMatch(/list failed/);
      expect(result.warning).not.toContain("backup-secret");
    }
    expect(run.finished()[0]).toMatchObject({ state: "succeeded" });
  });

  it("does not start pg_dump when the client is older than the server", async () => {
    const run = harness({
      pgDumpVersion: async () => "pg_dump (PostgreSQL) 16.4",
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed")
      expect(result.message).toMatch(/PostgreSQL 16/);
    expect(run.spawned()).toBe(0);
    expect(run.finished()[0]?.state).toBe("failed");
  });

  it("rejects the upload when pg_dump is killed mid-stream", async () => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let release: (code: number | null) => void = () => undefined;
    let completed = false;
    const run = harness({
      timeoutMs: 30,
      spawnDump: () => ({
        stdout,
        stderr,
        kill() {
          stdout.destroy();
          release(null);
        },
        exited: new Promise<number | null>((resolve) => {
          release = resolve;
        }),
      }),
      startUpload(body) {
        return {
          done: () =>
            new Promise<void>((resolve, reject) => {
              body.on("end", () => {
                completed = true;
                resolve();
              });
              body.on("error", (error) => {
                reject(error instanceof Error ? error : new Error("upload failed"));
              });
            }),
          abort: async () => undefined,
        };
      },
    });
    stdout.write(Buffer.from("partial-dump"));
    const result = await executeBackup(run.deps, "schedule");
    expect(completed).toBe(false);
    expect(result.outcome).toBe("failed");
    expect(run.deleted()).toEqual([]);
  });

  it("waits for a slow upload to settle before deleting a timed-out object", async () => {
    const events: string[] = [];
    let objectPresent = false;
    let completed = false;
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let release: (code: number | null) => void = () => undefined;
    const run = harness({
      timeoutMs: 20,
      spawnDump: () => ({
        stdout,
        stderr,
        kill() {
          stdout.destroy();
          release(null);
        },
        exited: new Promise<number | null>((resolve) => {
          release = resolve;
        }),
      }),
      startUpload(body) {
        return {
          done: () =>
            new Promise<void>((resolve, reject) => {
              body.on("end", () => {
                setTimeout(() => {
                  completed = true;
                  objectPresent = true;
                  events.push("complete");
                  resolve();
                }, 80);
              });
              body.on("error", (error) => {
                setTimeout(() => {
                  objectPresent = true;
                  events.push("settle");
                  reject(error instanceof Error ? error : new Error("upload failed"));
                }, 80);
              });
            }),
          abort: async () => {
            events.push("abort");
          },
        };
      },
      deleteObject: async () => {
        events.push("delete");
        objectPresent = false;
      },
      headObject: async () =>
        objectPresent ? { size: 20, runId: "run-1" } : null,
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(completed).toBe(false);
    expect(events.indexOf("settle")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("settle")).toBeLessThan(events.indexOf("delete"));
    expect(objectPresent).toBe(false);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.message).toMatch(/time limit/);
      expect(result.message).not.toMatch(/still in the bucket/);
    }
  });

  it("says when a failed backup object is still in the bucket", async () => {
    let checks = 0;
    const run = harness({
      spawnDump: () => dump(1, "stopped"),
      headObject: async () => {
        checks += 1;
        if (checks === 1) return null;
        return { size: 12, runId: "run-1" };
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed")
      expect(result.message).toMatch(/still in the bucket/);
  });

  it("keeps a stored backup when recording success fails and does not prune", async () => {
    const writes: string[] = [];
    let listed = false;
    const run = harness({
      finishRun: async (input) => {
        writes.push(input.state);
        if (input.state === "succeeded") throw new Error("history write failed");
      },
      listKeys: async () => {
        listed = true;
        return ["sample-shop/shop-20260101T000000Z.dump"];
      },
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(listed).toBe(false);
    expect(run.deleted()).toEqual([]);
    expect(writes).toEqual(["succeeded", "succeeded"]);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed")
      expect(result.message).toMatch(/could not be recorded/);
  });

  it("moves to the next second instead of overwriting an existing key", async () => {
    const occupied = new Set(["sample-shop/shop-20370405T140309Z.dump"]);
    const uploaded: string[] = [];
    const run = harness({
      retention: async () => 2,
      headObject: async (key) => {
        if (!occupied.has(key)) return null;
        return key.endsWith("140309Z.dump")
          ? { size: 9, runId: "earlier-run" }
          : { size: 4, runId: "run-1" };
      },
      startUpload(body, key) {
        uploaded.push(key);
        return {
          done: () =>
            new Promise<void>((resolve, reject) => {
              body.on("end", () => {
                occupied.add(key);
                resolve();
              });
              body.on("error", (error) => {
                reject(error instanceof Error ? error : new Error("upload failed"));
              });
              body.resume();
            }),
          abort: async () => undefined,
        };
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(uploaded).toEqual(["sample-shop/shop-20370405T140310Z.dump"]);
    expect(result).toMatchObject({
      outcome: "succeeded",
      objectKey: "sample-shop/shop-20370405T140310Z.dump",
    });
    expect(run.deleted()).not.toContain("sample-shop/shop-20370405T140309Z.dump");
  });

  it("does not prune when the lock is lost after the object is verified", async () => {
    let releaseLost: (value?: void) => void = () => undefined;
    const run = harness({
      tryLock: async () => ({
        lost: new Promise<void>((resolve) => {
          releaseLost = resolve;
        }),
        release: async () => undefined,
      }),
      headObject: async (key) => {
        if (!run.present.has(key) || run.deleted().includes(key)) return null;
        releaseLost();
        return { size: 4, runId: "run-1" };
      },
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(run.deleted()).toEqual([]);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.message).toContain(LOCK_LOST_MESSAGE);
      expect(result.message).toMatch(/kept/);
    }
    expect(run.finished().some((item) => item.state === "succeeded")).toBe(false);
  });

  it("does not prune when the lock is lost after success is recorded", async () => {
    let releaseLost: (value?: void) => void = () => undefined;
    const writes: string[] = [];
    const run = harness({
      tryLock: async () => ({
        lost: new Promise<void>((resolve) => {
          releaseLost = resolve;
        }),
        release: async () => undefined,
      }),
      finishRun: async (input) => {
        writes.push(input.state);
        if (input.state === "succeeded" && input.warning == null) releaseLost();
      },
    });
    const result = await executeBackup(run.deps, "schedule");
    expect(run.deleted()).toEqual([]);
    expect(writes[0]).toBe("succeeded");
    expect(writes).toContain("failed");
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.message).toMatch(/kept/);
  });

  it("records preparation failures that happen before the dump starts", async () => {
    const cases = [
      { reapStale: async () => Promise.reject(new Error("reap failed")) },
      { serverVersionNum: async () => Promise.reject(new Error("version failed")) },
      { currentDatabase: async () => Promise.reject(new Error("database failed")) },
    ];
    for (const broken of cases) {
      const run = harness(broken);
      const result = await executeBackup(run.deps, "schedule");
      expect(result.outcome).toBe("failed");
      expect(run.finished()[0]?.state).toBe("failed");
      expect(run.spawned()).toBe(0);
    }
  });

  it("discards a lock client when its connection fails", async () => {
    const emitter = new EventEmitter();
    const released: string[] = [];
    const crashes: unknown[] = [];
    const client = {
      on(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.on(event, listener);
      },
      off(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.off(event, listener);
      },
      release(error?: Error) {
        released.push(error?.message ?? "clean");
      },
    };
    const held = observeLockClient(client, async () => undefined);
    const onCrash = (error: unknown) => crashes.push(error);
    process.on("uncaughtException", onCrash);
    try {
      expect(() => emitter.emit("error", new Error("connection terminated"))).not.toThrow();
      await held.lost;
      await held.release();
    } finally {
      process.off("uncaughtException", onCrash);
    }
    expect(crashes).toEqual([]);
    expect(released).toEqual(["connection terminated"]);
  });

  it("handles a socket error while unlocking and returns the client only once", async () => {
    vi.useFakeTimers();
    const connection = Object.assign(new EventEmitter(), { release: vi.fn() });
    const unlockError = new Error("read ECONNRESET");
    const held = observeLockClient(connection, () => {
      return new Promise<void>(() => undefined);
    });
    const releasing = held.release();
    try {
      expect(() => connection.emit("error", unlockError)).not.toThrow();
    } finally {
      await vi.advanceTimersByTimeAsync(OPERATION_DEADLINE_MS);
      await releasing;
    }
    await held.lost;
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(unlockError);
    expect(connection.listenerCount("error")).toBe(0);
  });

  it("discards a client when unlocking stalls", async () => {
    vi.useFakeTimers();
    const connection = Object.assign(new EventEmitter(), { release: vi.fn() });
    const held = observeLockClient(connection, () => new Promise<void>(() => undefined));
    const pending = held.release();
    await vi.advanceTimersByTimeAsync(OPERATION_DEADLINE_MS);
    await pending;
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  });

  it("stops the run when the lock connection errors mid-dump", async () => {
    const emitter = new EventEmitter();
    const released: string[] = [];
    const client = {
      on(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.on(event, listener);
      },
      off(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.off(event, listener);
      },
      release(error?: Error) {
        released.push(error?.message ?? "clean");
      },
    };
    const held = observeLockClient(client, async () => {
      released.push("unlock");
    });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let killed = false;
    let completed = false;
    let aborted = 0;
    let started: (value?: void) => void = () => undefined;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    let releaseExit: (code: number | null) => void = () => undefined;
    const crashes: unknown[] = [];
    const onCrash = (error: unknown) => crashes.push(error);
    process.on("uncaughtException", onCrash);
    process.on("unhandledRejection", onCrash);
    const run = harness({
      tryLock: async () => held,
      spawnDump: () => {
        started();
        return {
        stdout,
        stderr,
        kill() {
          killed = true;
          stdout.destroy();
          releaseExit(null);
        },
        exited: new Promise<number | null>((resolve) => {
          releaseExit = resolve;
        }),
      };
      },
      startUpload(body) {
        return {
          done: () =>
            new Promise<void>((resolve, reject) => {
              body.on("end", () => {
                completed = true;
                resolve();
              });
              body.on("error", (error) => {
                reject(error instanceof Error ? error : new Error("upload failed"));
              });
            }),
          abort: async () => {
            aborted += 1;
          },
        };
      },
    });
    try {
      const pending = executeBackup(run.deps, "manual");
      await startedPromise;
      stdout.write(Buffer.from("partial"));
      emitter.emit("error", new Error("connection terminated"));
      const result = await pending;
      expect(crashes).toEqual([]);
      expect(killed).toBe(true);
      expect(aborted).toBeGreaterThan(0);
      expect(completed).toBe(false);
      expect(released).toEqual(["connection terminated"]);
      expect(run.deleted()).toEqual([]);
      expect(result.outcome).toBe("failed");
      if (result.outcome === "failed") expect(result.message).toContain(LOCK_LOST_MESSAGE);
      expect(run.finished()[0]?.state).toBe("failed");
    } finally {
      process.off("uncaughtException", onCrash);
      process.off("unhandledRejection", onCrash);
    }
  });

  it("stamps an upload with this run id and refuses to replace an existing object", () => {
    expect(backupUploadRequest("backups", "prefix/shop.dump", "run-1")).toEqual({
      Bucket: "backups",
      Key: "prefix/shop.dump",
      ContentType: "application/octet-stream",
      Metadata: { [BACKUP_RUN_METADATA_KEY]: "run-1" },
      IfNoneMatch: "*",
    });
  });

  it("does not start an upload when the lock is already lost", async () => {
    let uploads = 0;
    let releaseLost: (value?: void) => void = () => undefined;
    const run = harness({
      tryLock: async () => ({
        lost: new Promise<void>((resolve) => {
          releaseLost = resolve;
        }),
        release: async () => undefined,
      }),
      headObject: async () => {
        releaseLost();
        return null;
      },
      startUpload() {
        uploads += 1;
        return {
          done: () => new Promise<void>(() => undefined),
          abort: async () => undefined,
        };
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(uploads).toBe(0);
    expect(run.spawned()).toBe(0);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.message).toContain(LOCK_LOST_MESSAGE);
  });

  it("leaves another run's object in place when cleaning up after a lock loss", async () => {
    const key = "sample-shop/shop-20370405T140309Z.dump";
    const objects = new Map<string, { runId: string; size: number }>();
    const removed: string[] = [];
    let releaseLost: (value?: void) => void = () => undefined;
    let uploadStarted: (value?: void) => void = () => undefined;
    const uploadStartedPromise = new Promise<void>((resolve) => {
      uploadStarted = resolve;
    });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let releaseExit: (code: number | null) => void = () => undefined;
    const run = harness({
      tryLock: async () => ({
        lost: new Promise<void>((resolve) => {
          releaseLost = resolve;
        }),
        release: async () => undefined,
      }),
      spawnDump: () => ({
        stdout,
        stderr,
        kill() {
          stdout.destroy();
          releaseExit(null);
        },
        exited: new Promise<number | null>((resolve) => {
          releaseExit = resolve;
        }),
      }),
      startUpload(body) {
        uploadStarted();
        return {
          done: () =>
            new Promise<void>((resolve, reject) => {
              body.on("end", () => resolve());
              body.on("error", (error) => {
                reject(error instanceof Error ? error : new Error("upload failed"));
              });
            }),
          abort: async () => undefined,
        };
      },
      headObject: async (objectKey) => {
        const found = objects.get(objectKey);
        return found ? { size: found.size, runId: found.runId } : null;
      },
      deleteObject: async (objectKey) => {
        removed.push(objectKey);
        objects.delete(objectKey);
      },
    });
    const pending = executeBackup(run.deps, "manual");
    await uploadStartedPromise;
    objects.set(key, { runId: "run-b", size: 40 });
    releaseLost();
    const result = await pending;
    expect(removed).toEqual([]);
    expect(objects.get(key)).toEqual({ runId: "run-b", size: 40 });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.message).toContain(key);
      expect(result.message).toMatch(/left in place/);
    }
  });

  it("records leftover upload parts with the object key", async () => {
    const seen: AbortSignal[] = [];
    const run = harness({
      spawnDump: () => dump(1, "stopped"),
      incompleteParts: async (key, signal) => {
        seen.push(signal);
        expect(key).toBe("sample-shop/shop-20370405T140309Z.dump");
        return ["incomplete-upload-id"];
      },
    });
    const result = await executeBackup(run.deps, "manual");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(run.deleted()).toEqual([]);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.message).toContain("sample-shop/shop-20370405T140309Z.dump");
      expect(result.message).toMatch(/parts/);
      expect(result.message).toContain("incomplete-upload-id");
    }
  });

  it("discards a lock client when its socket closes without an error", async () => {
    const emitter = new EventEmitter();
    const released: string[] = [];
    const crashes: unknown[] = [];
    const client = {
      on(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.on(event, listener);
      },
      off(event: "error" | "end", listener: (error?: unknown) => void) {
        emitter.off(event, listener);
      },
      release(error?: Error) {
        released.push(error?.message ?? "clean");
      },
    };
    const held = observeLockClient(client, async () => undefined);
    const onCrash = (error: unknown) => crashes.push(error);
    process.on("uncaughtException", onCrash);
    try {
      expect(() => emitter.emit("end")).not.toThrow();
      await held.lost;
      await held.release();
    } finally {
      process.off("uncaughtException", onCrash);
    }
    expect(crashes).toEqual([]);
    expect(released).toEqual([LOCK_LOST_MESSAGE]);
  });
});
