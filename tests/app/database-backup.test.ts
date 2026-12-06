import { describe, expect, it } from "vitest";
import {
  PG_DUMP_ARGS,
  addCalendarMonths,
  backupObjectKey,
  backupStorageFromEnv,
  clientCompatible,
  keysToPrune,
  pgEnvironment,
  redactSecrets,
  scheduledBackupDue,
} from "@/domain/database-backup";

const prefix = "sample-shop";
const at = new Date("2037-04-05T14:03:09.123Z");

describe("database backup rules", () => {
  it("names the missing storage variables and ignores any other bucket", () => {
    const missing = backupStorageFromEnv(
      {
        S3_BUCKET: "public-media",
        S3_ACCESS_KEY_ID: "media-key",
        S3_SECRET_ACCESS_KEY: "media-secret",
        BACKUP_S3_ENDPOINT: "https://example.r2.cloudflarestorage.com",
      },
      prefix,
    );
    expect(missing).toEqual({
      configured: false,
      missing: [
        "BACKUP_S3_BUCKET",
        "BACKUP_S3_ACCESS_KEY_ID",
        "BACKUP_S3_SECRET_ACCESS_KEY",
      ],
    });
    const ready = backupStorageFromEnv(
      {
        BACKUP_S3_ENDPOINT: " https://example.r2.cloudflarestorage.com ",
        BACKUP_S3_BUCKET: "backups",
        BACKUP_S3_ACCESS_KEY_ID: "key",
        BACKUP_S3_SECRET_ACCESS_KEY: "secret",
        BACKUP_S3_PREFIX: "/sample-shop/",
        S3_BUCKET: "public-media",
      },
      "other-app",
    );
    expect(ready).toMatchObject({
      configured: true,
      bucket: "backups",
      region: "auto",
      prefix: "sample-shop",
    });
    expect(
      backupStorageFromEnv(
        {
          BACKUP_S3_ENDPOINT: "https://example.r2.cloudflarestorage.com",
          BACKUP_S3_BUCKET: "backups",
          BACKUP_S3_ACCESS_KEY_ID: "key",
          BACKUP_S3_SECRET_ACCESS_KEY: "secret",
          BACKUP_S3_REGION: "auto",
        },
        prefix,
      ),
    ).toMatchObject({ prefix, region: "auto" });
  });

  it("names a backup with the database and a UTC second stamp", () => {
    expect(backupObjectKey(prefix, "shop", at)).toBe(
      "sample-shop/shop-20370405T140309Z.dump",
    );
    expect(backupObjectKey("/sample-shop/", "shop", at)).toBe(
      "sample-shop/shop-20370405T140309Z.dump",
    );
    expect(PG_DUMP_ARGS).toEqual([
      "--format=custom",
      "--no-owner",
      "--no-privileges",
    ]);
    expect(PG_DUMP_ARGS.join(" ")).not.toMatch(/password|postgresql:\/\//);
  });

  it("keeps the password in PGPASSWORD only", () => {
    expect(
      pgEnvironment("postgres://shop:p%40ss@127.0.0.1:55432/shop?sslmode=require"),
    ).toEqual({
      PGHOST: "127.0.0.1",
      PGPORT: "55432",
      PGUSER: "shop",
      PGPASSWORD: "p@ss",
      PGDATABASE: "shop",
      PGSSLMODE: "require",
    });
    expect(() => pgEnvironment("https://example.test/shop")).toThrow(
      "PostgreSQL URL",
    );
  });

  it("deletes only older keys that match this app's backup names", () => {
    const keys = [
      "sample-shop/shop-20260301T000000Z.dump",
      "sample-shop/notes.txt",
      "sample-shop/shop-20260101T000000Z.dump",
      "other/shop-20250101T000000Z.dump",
      "sample-shop/shop-20260201T000000Z.dump",
      "sample-shop/otherdb-20250101T000000Z.dump",
    ];
    expect(keysToPrune(keys, 2, prefix, "shop")).toEqual([
      "sample-shop/shop-20260101T000000Z.dump",
    ]);
    expect(keysToPrune(keys, 3, prefix, "shop")).toEqual([]);
    expect(keysToPrune(keys, 1, prefix, "shop")).toEqual([
      "sample-shop/shop-20260101T000000Z.dump",
      "sample-shop/shop-20260201T000000Z.dump",
    ]);
  });

  it("compares pg_dump's major version with the server", () => {
    const client = "pg_dump (PostgreSQL) 17.5 (Debian 17.5-1.pgdg120+1)";
    expect(clientCompatible(client, 170005)).toMatchObject({
      ok: true,
      clientMajor: 17,
      serverMajor: 17,
    });
    expect(clientCompatible(client, 180000)).toMatchObject({ ok: false });
    expect(clientCompatible("pg_dump (PostgreSQL) 18.1", 170005)).toMatchObject({
      ok: true,
      clientMajor: 18,
    });
    const missingClient = clientCompatible("", 170005);
    const unreadableClient = clientCompatible("pg_dump", 170005);
    expect(missingClient.ok).toBe(false);
    expect(unreadableClient.ok).toBe(false);
    if (!missingClient.ok) expect(missingClient.message).toMatch(/not installed/);
    if (!unreadableClient.ok)
      expect(unreadableClient.message).toMatch(/unrecognized/);
  });

  it("removes credentials from a recorded error", () => {
    const text = redactSecrets(
      "failed postgres://shop:secret-db-pass@database.example.test/shop PGPASSWORD=secret-db-pass key secret-access",
      ["secret-db-pass", "secret-access"],
    );
    expect(text).not.toContain("secret-db-pass");
    expect(text).not.toContain("secret-access");
    expect(text).toContain("[redacted]");
    expect(text).toContain("PGPASSWORD=[redacted]");
  });

  it("schedules the first backup immediately, then by calendar month", () => {
    const jan31 = new Date("2026-01-31T15:04:05.000Z");
    expect(addCalendarMonths(jan31, 1).toISOString()).toBe(
      "2026-02-28T15:04:05.000Z",
    );
    expect(
      addCalendarMonths(new Date("2024-01-31T00:00:00.000Z"), 1).toISOString(),
    ).toBe("2024-02-29T00:00:00.000Z");
    expect(
      addCalendarMonths(new Date("2026-03-31T08:00:00.000Z"), 1).toISOString(),
    ).toBe("2026-04-30T08:00:00.000Z");
    const base = {
      frequency: "monthly" as const,
      storageConfigured: true,
      lastScheduledFailureAt: null,
    };
    expect(
      scheduledBackupDue({ ...base, now: jan31, lastSuccessAt: null }),
    ).toMatchObject({ due: true });
    const next = scheduledBackupDue({
      ...base,
      now: new Date("2026-02-28T15:04:04.999Z"),
      lastSuccessAt: jan31,
    });
    expect(next.due).toBe(false);
    expect(next.nextDueAt?.toISOString()).toBe("2026-02-28T15:04:05.000Z");
    expect(
      scheduledBackupDue({
        ...base,
        now: new Date("2026-02-28T15:04:05.000Z"),
        lastSuccessAt: jan31,
      }).due,
    ).toBe(true);
  });

  it("waits six hours after a failed scheduled run and ignores that wait when off", () => {
    const now = new Date("2026-06-15T12:00:00.000Z");
    const success = new Date("2026-05-01T12:00:00.000Z");
    expect(
      scheduledBackupDue({
        frequency: "monthly",
        now,
        storageConfigured: true,
        lastSuccessAt: success,
        lastScheduledFailureAt: new Date("2026-06-15T11:00:00.000Z"),
      }).due,
    ).toBe(false);
    expect(
      scheduledBackupDue({
        frequency: "monthly",
        now,
        storageConfigured: true,
        lastSuccessAt: success,
        lastScheduledFailureAt: new Date("2026-06-15T05:00:00.000Z"),
      }).due,
    ).toBe(true);
    expect(
      scheduledBackupDue({
        frequency: "monthly",
        now,
        storageConfigured: true,
        lastSuccessAt: null,
        lastScheduledFailureAt: new Date("2026-06-15T11:00:00.000Z"),
      }).due,
    ).toBe(false);
    expect(
      scheduledBackupDue({
        frequency: "off",
        now,
        storageConfigured: true,
        lastSuccessAt: null,
        lastScheduledFailureAt: null,
      }),
    ).toEqual({ due: false, nextDueAt: null });
    expect(
      scheduledBackupDue({
        frequency: "daily",
        now,
        storageConfigured: false,
        lastSuccessAt: null,
        lastScheduledFailureAt: null,
      }),
    ).toEqual({ due: false, nextDueAt: null });
    expect(
      scheduledBackupDue({
        frequency: "weekly",
        now: new Date("2026-06-08T12:00:00.000Z"),
        storageConfigured: true,
        lastSuccessAt: new Date("2026-06-01T12:00:00.000Z"),
        lastScheduledFailureAt: null,
      }).due,
    ).toBe(true);
    expect(
      scheduledBackupDue({
        frequency: "daily",
        now: new Date("2026-06-02T11:00:00.000Z"),
        storageConfigured: true,
        lastSuccessAt: new Date("2026-06-01T12:00:00.000Z"),
        lastScheduledFailureAt: null,
      }).due,
    ).toBe(false);
  });
});
