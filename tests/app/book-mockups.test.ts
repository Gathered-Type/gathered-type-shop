import { afterEach, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { readdir, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import {
  coverAspect,
  isStorePhoto,
  mockupNotes,
  rankMockupTemplates,
  type MockupReport,
} from "../../src/domain/book-mockups";
import { pageCount } from "../../src/domain/catalog";
import { productSchema } from "../../src/domain/validation";
import {
  availableMockupTemplates,
  imageFile,
  mockupsDir,
  renderMockup,
} from "../../src/server/book-mockups";
import { product } from "./fixtures";

import { mockupTemplates } from "../../src/server/book-mockups";

const paperback = mockupTemplates.find(({ binding, thickness }) =>
  binding === "paperback" && thickness === "thick",
)!;

it("ranks a selected pack’s paperback style for every cover shape", () => {
  for (const aspect of [0.3, 0.7, 1, 2]) {
    expect(rankMockupTemplates({ binding: "paperback", aspect }, mockupTemplates)[0].binding)
      .toBe("paperback");
  }
});

it("lists exactly the baked template packs, with matching shapes and previews", async () => {
  const dir = path.join(mockupsDir(), "templates");
  const known = mockupTemplates;
  const names = await readdir(dir);
  const baked = known.filter(({ id }) => names.includes(id));
  expect(names.sort()).toEqual(baked.map(({ id }) => id).sort());
  expect(names).toContain(paperback.id);
  for (const t of baked) {
    const pack = JSON.parse(
      await readFile(path.join(dir, t.id, "pack.json"), "utf8"),
    );
    expect(pack.id).toBe(t.id);
    expect(pack.size).toBe(2000);
    const front = pack.slots.find((s: { name: string }) => s.name === "front");
    expect(front.aspect).toBeCloseTo(t.aspect, 9);
    expect(pack.slots.some((s: { name: string }) => s.name === "spine")).toBe(
      t.spine,
    );
    for (const file of [pack.base, ...pack.probes])
      expect(existsSync(path.join(dir, t.id, file))).toBe(true);
    expect(existsSync(path.resolve(`public/book-mockups/${t.id}.jpg`))).toBe(
      true,
    );
  }
});

it("explains trimming, proportions, soft covers and plain spines to staff", () => {
  const base: MockupReport = {
    template: "synthetic-spine-style",
    width: 2000,
    height: 2000,
    trimmed: null,
    front: { source: [1650, 2550], cropped_percent: 0, low_resolution: false },
    spine: null,
    spine_generated: false,
    ms: 500,
    peak_rss_mb: 30,
  };
  const spine = { ...mockupTemplates[0], spine: true };
  expect(mockupNotes(base, spine)).toEqual([]);
  const notes = mockupNotes(
    {
      ...base,
      trimmed: [10, 10, 600, 900],
      front: {
        source: [600, 900],
        cropped_percent: 0,
        low_resolution: true,
      },
      spine_generated: true,
      proportions: {
        source_aspect: 0.6,
        template_aspect: 0.815,
        front_quad: [],
      },
    },
    spine,
  );
  expect(notes).toHaveLength(4);
  expect(notes[1]).toContain("original cover’s proportions");
});

it("measures the cover shape without a plain white margin, as the renderer trims it", () => {
  const image = (
    w: number,
    h: number,
    paint: (x: number, y: number) => [number, number, number],
  ) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        data.set([...paint(x, y), 255], (y * w + x) * 4);
    return data;
  };
  // A 110 × 170 cover on a white page of 130 × 190 (the browser fixture).
  const inside = (x: number, y: number) =>
    x >= 10 && x < 120 && y >= 10 && y < 180;
  const margin = image(130, 190, (x, y) =>
    inside(x, y) ? [29, 78, 154] : [255, 255, 255],
  );
  expect(coverAspect(margin, 130, 190)).toBeCloseTo(110 / 170, 5);
  expect(rankMockupTemplates({ pages: 158, aspect: 110 / 170 }, mockupTemplates)[0].id).toBe(
    paperback.id,
  );
  // A full-bleed or coloured cover keeps its whole shape.
  const bleed = image(130, 190, () => [29, 78, 154]);
  expect(coverAspect(bleed, 130, 190)).toBeCloseTo(130 / 190, 5);
  // A white cover with a small dark title is not cropped to the title.
  const title = image(130, 190, (x, y) =>
    x >= 40 && x < 90 && y >= 30 && y < 40 ? [0, 0, 0] : [255, 255, 255],
  );
  expect(coverAspect(title, 130, 190)).toBeCloseTo(130 / 190, 5);
});
it("recognises generated store photos so they are not used as flat covers", () => {
  for (const url of [
    "/api/media/file/what-if-store-photo.jpg",
    "/api/media/file/what-if-store-photo-2.jpg",
    "/api/media/file/book-store-photo.jpeg?v=3",
  ])
    expect(isStorePhoto(url)).toBe(true);
  for (const url of [
    "/api/media/file/what-if-front.jpg",
    "/api/media/file/store-photo-ideas.png",
    "/legacy-media/0b7870ed.webp",
  ])
    expect(isStorePhoto(url)).toBe(false);
});
it("reads only this shop's uploaded or imported images", () => {
  expect(imageFile("/api/media/file/cover%20one.jpg")).toBe(
    path.resolve("media", "cover one.jpg"),
  );
  expect(imageFile("/legacy-media/2024/05/cover.jpg")).toBe(
    path.resolve("public/legacy-media/2024/05/cover.jpg"),
  );
  for (const url of [
    "/api/media/file/../../.env",
    "/api/media/file/%2e%2e/%2e%2e/.env",
    "/api/media/file/",
    "/legacy-media/../../.env",
    "/media/cover.jpg",
    "/public/book-mockups/x.jpg",
    "file:///etc/passwd",
  ])
    expect(() => imageFile(url), url).toThrow("uploaded images");
});

it("lets only managers and admins make store photos", async () => {
  for (const role of ["cashier", "fulfillment", "reader"] as const)
    await expect(
      renderMockup(
        { id: "staff", role },
        {
          template: "removed-style",
          cover: "/api/media/file/x.jpg",
        },
      ),
    ).rejects.toThrow("Permission denied");
  await expect(
    renderMockup(
      { id: "staff", role: "manager" },
      {
        template: "not-a-style",
        cover: "/api/media/file/x.jpg",
      },
    ),
  ).rejects.toThrow("photo styles");
});

const renderer =
  process.env.BOOKMOCK_BIN || path.join(mockupsDir(), "bin/bookmock");
it("offers the configured styles when the renderer is installed", async () => {
  vi.stubEnv("BOOKMOCK_BIN", process.execPath);
  expect(availableMockupTemplates().map(({ id }) => id)).toContain(
    paperback.id,
  );
  expect(availableMockupTemplates().map(({ id }) => id)).not.toContain(
    "removed-style",
  );
  await expect(
    renderMockup(
      { id: "staff", role: "manager" },
      { template: "removed-style", cover: "/api/media/file/x.jpg" },
    ),
  ).rejects.toThrow("photo styles");
  vi.stubEnv("BOOKMOCK_BIN", path.join(mockupsDir(), "nonexistent-renderer"));
  expect(availableMockupTemplates()).toEqual([]);
});

const created: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const file of created.splice(0)) await rm(file, { force: true });
});
async function upload(image: Sharp) {
  await mkdir(path.resolve("media"), { recursive: true });
  const name = `mockup-test-${randomUUID()}.png`;
  await writeFile(path.resolve("media", name), await image.png().toBuffer());
  created.push(path.resolve("media", name));
  return `/api/media/file/${name}`;
}

it.skipIf(!existsSync(renderer))(
  "renders a supplied cover with the configured paperback pack",
  async () => {
      const cover = await upload(
      sharp({
        create: { width: 600, height: 1200, channels: 3, background: "#216984" },
      }),
    );
    const result = await renderMockup(
      { id: "staff", role: "manager" },
      { template: paperback.id, cover },
    );
    expect(result.report.template).toBe(paperback.id);
    expect(result.report.proportions?.source_aspect).toBe(0.5);
    expect(result.report.front.cropped_percent).toBe(0);
    const jpeg = Buffer.from(result.image.split(",")[1], "base64");
    const metadata = await sharp(jpeg).metadata();
    expect([metadata.format, metadata.width, metadata.height]).toEqual([
      "jpeg",
      2000,
      2000,
    ]);
    const color = await sharp(jpeg)
      .extract({ left: 1000, top: 1000, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect(color[2]).toBeGreaterThan(color[0] + 50);
  },
);

it("validates and formats the printed page count", () => {
  const p = product();
  expect(productSchema.parse({ ...p, pages: 158 }).pages).toBe(158);
  expect(productSchema.parse(p).pages).toBeUndefined();
  for (const pages of [0, 1.5, 10_001, -3])
    expect(productSchema.safeParse({ ...p, pages }).success).toBe(false);
  expect(pageCount(158, "en")).toBe("158");
  expect(pageCount(1158, "en")).toBe("1,158");
  expect(pageCount(158, "km")).toBe("១៥៨");
  expect(pageCount(1158, "km")).toBe("១១៥៨");
});
