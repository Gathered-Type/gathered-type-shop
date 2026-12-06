import { it, expect, afterEach, vi } from "vitest";
const moves = vi.hoisted(() => ({ crossDevice: false }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: async (...args: Parameters<typeof fs.rename>) => {
      if (
        moves.crossDevice &&
        String(args[1]).includes(".local/standalone-backups")
      )
        throw Object.assign(Error("Cross-device move"), { code: "EXDEV" });
      return fs.rename(...args);
    },
  };
});
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readlink,
  readdir,
  rm,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareStandalone } from "../../tools/start.mjs";
const roots: string[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "gathered-type-preview-test-"));
  roots.push(root);
  for (const dir of [
    "media",
    "public",
    ".next/static",
    ".next/standalone/media",
  ])
    await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, ".next/standalone/server.js"), "// fixture");
  return root;
}
afterEach(async () => {
  moves.crossDevice = false;
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
it("preserves uploads on a separate output mount without deleting the source copy", async () => {
  const root = await setup();
  await writeFile(
    join(root, ".next/standalone/media/runtime-only.png"),
    "retained",
  );
  moves.crossDevice = true;
  const result = await prepareStandalone(root);
  expect(result.backup).toContain(".next/standalone/.preserved-");
  expect(
    await readFile(join(result.backup!, "media/runtime-only.png"), "utf8"),
  ).toBe("retained");
  expect(await readFile(join(root, "media/runtime-only.png"), "utf8")).toBe(
    "retained",
  );
  await prepareStandalone(root);
});
it("preserves runtime uploads before linking the preview to canonical media and is repeatable", async () => {
  const root = await setup();
  await writeFile(join(root, "media/existing.png"), "same");
  await writeFile(join(root, ".next/standalone/media/existing.png"), "same");
  await writeFile(
    join(root, ".next/standalone/media/runtime-only.png"),
    "retained",
  );
  const first = await prepareStandalone(root);
  expect(await readFile(join(root, "media/runtime-only.png"), "utf8")).toBe(
    "retained",
  );
  expect(await readlink(join(root, ".next/standalone/media"))).toBe(
    "../../media",
  );
  expect(
    await readFile(join(first.backup!, "media/runtime-only.png"), "utf8"),
  ).toBe("retained");
  await prepareStandalone(root);
  expect(await readdir(join(root, "media"))).toEqual([
    "existing.png",
    "runtime-only.png",
  ]);
});
it("refuses conflicts before copying any upload or changing either storage directory", async () => {
  const root = await setup();
  await writeFile(join(root, "media/conflict.png"), "canonical");
  await writeFile(join(root, ".next/standalone/media/conflict.png"), "runtime");
  await writeFile(join(root, ".next/standalone/media/a-new.png"), "new");
  await expect(prepareStandalone(root)).rejects.toThrow("Media conflict");
  expect(await readFile(join(root, "media/conflict.png"), "utf8")).toBe(
    "canonical",
  );
  expect(
    await readFile(join(root, ".next/standalone/media/conflict.png"), "utf8"),
  ).toBe("runtime");
  await expect(access(join(root, "media/a-new.png"))).rejects.toThrow();
});
it("removes only a byte-identical copied environment and retains a differing one", async () => {
  const root = await setup();
  await writeFile(join(root, ".env"), "LOCAL_ONLY=test");
  await writeFile(join(root, ".next/standalone/.env"), "LOCAL_ONLY=test");
  await prepareStandalone(root);
  await expect(access(join(root, ".next/standalone/.env"))).rejects.toThrow();
  await writeFile(join(root, ".next/standalone/.env"), "OTHER=test");
  await expect(prepareStandalone(root)).rejects.toThrow("environment differs");
  expect(await readFile(join(root, ".next/standalone/.env"), "utf8")).toBe(
    "OTHER=test",
  );
});
