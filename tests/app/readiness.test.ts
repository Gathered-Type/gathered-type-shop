import { readdir } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { databaseReady, REQUIRED_MIGRATION } from "../../src/server/readiness";
it("tracks the latest application migration", async () => {
  expect(REQUIRED_MIGRATION).toBe(
    (await readdir("database"))
      .filter((n) => n.endsWith(".sql"))
      .sort()
      .at(-1),
  );
});
it("refuses an old or unavailable database and accepts the required migration", async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rowCount: 0 })
    .mockRejectedValueOnce(Error("database unavailable"))
    .mockResolvedValueOnce({ rowCount: 1 });
  expect(await databaseReady({ query })).toBe(false);
  expect(await databaseReady({ query })).toBe(false);
  expect(await databaseReady({ query })).toBe(true);
  expect(query).toHaveBeenLastCalledWith(
    "SELECT 1 FROM shop.migrations WHERE name = $1",
    [REQUIRED_MIGRATION],
  );
});
