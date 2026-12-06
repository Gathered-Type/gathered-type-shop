import { expect, it } from "vitest";
import sharp from "sharp";
import { convertCoverPdf } from "../../src/server/book-cover-pdf";
import { COVER_PDF_MAX_BYTES } from "../../src/domain/book-cover-pdf";
import { coverPdf, foldlessWrapPdf } from "../fixtures/cover-pdfs";

const manager = { id: "pdf-manager", role: "manager" as const };
it("extracts the front and printed spine from trim/fold marks and removes only full-page red guides", async () => {
  const r = await convertCoverPdf(manager, await coverPdf({ guides: true }));
  expect(r.layout).toBe("spread-right");
  expect(r.width).toBe(3200);
  expect(r.front.x / r.width).toBeCloseTo(315 / 600, 2);
  expect(r.spine!.width / r.width).toBeCloseTo(30 / 600, 2);
  expect(r.notes).toContain("Full-page red print guides removed.");
  const image = sharp(Buffer.from(r.image.split(",")[1], "base64"));
  const pixel = async (x: number, y: number) => [
    ...(await image
      .clone()
      .extract({ left: x, top: y, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer()),
  ];
  const green = await pixel(Math.ceil(r.front.x) + 10, 10);
  expect(green[1]).toBeGreaterThan(140);
  expect(green[0]).toBeLessThan(60);
  const guide = await pixel(Math.round((335 / 600) * 3200), 100);
  expect(guide[1]).toBeGreaterThan(140);
  expect(guide[0]).toBeLessThan(60);
  const strip = await pixel(Math.round((435 / 600) * 3200), 100);
  expect(strip[0]).toBeGreaterThan(230);
  expect(strip[1]).toBeLessThan(50);
  const art = await pixel(
    Math.round(((345 + 70 - 30) * 3200) / 600),
    Math.round(((470 - 205) * 3200) / 600),
  );
  expect(art[0]).toBeGreaterThan(230);
  expect(art[1]).toBeLessThan(50);
});
it("uses black fold marks, accepts a front-only PDF and respects page rotation/selection", async () => {
  const spread = await convertCoverPdf(manager, await coverPdf());
  expect(spread.spine).not.toBeNull();
  const front = await convertCoverPdf(
    manager,
    await coverPdf({ frontOnly: true, pages: 2 }),
    2,
  );
  expect(front.layout).toBe("front");
  expect(front.front).toEqual({
    x: 0,
    y: 0,
    width: front.width,
    height: front.height,
  });
  expect(front.pages).toBe(2);
  expect(front.page).toBe(2);
  const rotated = await convertCoverPdf(
    manager,
    await coverPdf({ frontOnly: true, rotate: 90 }),
  );
  expect(rotated.width).toBeGreaterThan(rotated.height);
  expect(rotated.front.x + rotated.front.width).toBeLessThanOrEqual(
    rotated.width,
  );
});
it("finds the front of a full wrap without fold marks", async () => {
  // A narrow synthetic paperback wrap with readable spine text.
  const standard = await convertCoverPdf(
    manager,
    await foldlessWrapPdf({ front: 289, height: 506, spine: 12.4 }),
  );
  expect(standard.layout).toBe("spread-right");
  const toPoints = 590.4 / standard.width;
  expect(Math.abs(standard.front.x * toPoints - 301.4)).toBeLessThanOrEqual(2);
  expect(Math.abs(standard.front.width * toPoints - 289)).toBeLessThanOrEqual(2);
  expect(Math.abs(standard.spine!.width * toPoints - 12.4)).toBeLessThanOrEqual(2);
  expect(standard.notes.join(" ")).toContain("no fold marks");
  // A non-standard size: the front starts just outside the spine text.
  const custom = await convertCoverPdf(
    manager,
    await foldlessWrapPdf({ front: 300, height: 450, spine: 14 }),
  );
  const middle = custom.width / 2,
    fold = (314 / 614) * custom.width;
  expect(custom.front.x).toBeGreaterThan(middle + 5);
  // At most 2 pt of front is given up so the spine never shows.
  expect(custom.front.x).toBeGreaterThanOrEqual(fold - 1);
  expect(custom.front.x).toBeLessThanOrEqual(fold + (2 / 614) * custom.width);
  expect(custom.spine).not.toBeNull();
  // An outlined spine title on a 5.25 × 8 in wrap still marks the spine.
  const outlined = await convertCoverPdf(
    manager,
    await foldlessWrapPdf({
      front: 378,
      height: 576,
      spine: 31.68,
      spineText: false,
      outlinedSpine: true,
    }),
  );
  expect(outlined.front.x / outlined.width).toBeCloseTo(409.68 / 787.68, 3);
  // Artwork across the whole centre is not mistaken for a spine title.
  const art = await convertCoverPdf(
    manager,
    await foldlessWrapPdf({
      front: 300,
      height: 450,
      spine: 0,
      spineText: false,
      wraparoundArt: true,
    }),
  );
  expect(art.front.x).toBeCloseTo(art.width / 2, 0);
  // A stapled booklet with no spine text is two halves.
  const booklet = await convertCoverPdf(
    manager,
    await foldlessWrapPdf({
      front: 300,
      height: 450,
      spine: 0,
      spineText: false,
    }),
  );
  expect(booklet.front.x).toBeCloseTo(booklet.width / 2, 0);
  expect(booklet.spine).toBeNull();
});
it("rejects unauthorized, oversized, malformed and overlong PDFs without poisoning the queue", async () => {
  let read = false;
  await expect(
    convertCoverPdf({ id: "reader", role: "reader" }, async () => {
      read = true;
      return new Uint8Array();
    }),
  ).rejects.toThrow("Permission denied");
  expect(read).toBe(false);
  await expect(
    convertCoverPdf(manager, new Uint8Array(COVER_PDF_MAX_BYTES + 1)),
  ).rejects.toThrow("20 MB");
  await expect(
    convertCoverPdf(manager, new Uint8Array([1, 2, 3])),
  ).rejects.toThrow("PDF file");
  await expect(
    convertCoverPdf(manager, Buffer.from("%PDF-1.7 broken")),
  ).rejects.toThrow("could not be read");
  await expect(
    convertCoverPdf(manager, await coverPdf({ pages: 21 })),
  ).rejects.toThrow("20 pages");
  await expect(convertCoverPdf(manager, await coverPdf(), 2)).rejects.toThrow(
    "existing page",
  );
  await expect(convertCoverPdf(manager, await coverPdf(), 0)).rejects.toThrow(
    "between",
  );
  expect(
    (await convertCoverPdf(manager, await coverPdf({ frontOnly: true })))
      .layout,
  ).toBe("front");
});
it("converts a valid cover PDF at the 20 MB upload boundary", async () => {
  const pdf = await coverPdf({ frontOnly: true, bytes: 20 * 1024 * 1024 });
  expect(pdf.byteLength).toBe(COVER_PDF_MAX_BYTES);
  expect((await convertCoverPdf(manager, pdf)).layout).toBe("front");
});
it("bounds pending PDF jobs before reading their upload bodies", async () => {
  let release!: (value: Uint8Array) => void;
  const gate = new Promise<Uint8Array>((resolve) => {
    release = resolve;
  });
  const bytes = await coverPdf({ frontOnly: true });
  const first = convertCoverPdf(manager, () => gate);
  const second = convertCoverPdf(manager, bytes);
  const third = convertCoverPdf(manager, bytes);
  let read = false;
  await expect(
    convertCoverPdf(manager, async () => {
      read = true;
      return bytes;
    }),
  ).rejects.toThrow("Other cover PDFs");
  expect(read).toBe(false);
  release(bytes);
  await Promise.all([first, second, third]);
});
