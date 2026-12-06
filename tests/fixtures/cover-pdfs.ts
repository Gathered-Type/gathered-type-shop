import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

export async function coverPdf(
  options: {
    frontOnly?: boolean;
    pages?: number;
    guides?: boolean;
    rotate?: number;
    bytes?: number;
  } = {},
) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < (options.pages || 1); i++) {
    const width = options.frontOnly ? 300 : 660;
    const page = doc.addPage([width, 500]);
    page.setTrimBox(30, 30, width - 60, 440);
    page.drawRectangle({
      x: 20,
      y: 20,
      width: width - 40,
      height: 460,
      color: rgb(0.1, 0.2, 0.8),
    });
    const frontX = options.frontOnly ? 30 : 345;
    page.drawRectangle({
      x: frontX,
      y: 20,
      width: width - frontX - 20,
      height: 460,
      color: rgb(0.1, 0.7, 0.3),
    });
    if (!options.frontOnly)
      page.drawRectangle({
        x: 315,
        y: 20,
        width: 30,
        height: 460,
        color: rgb(0.25, 0.25, 0.25),
      });
    page.drawText(`FRONT ${i + 1}`, {
      x: frontX + 30,
      y: 350,
      size: 28,
      font,
      color: rgb(1, 1, 1),
    });
    page.drawRectangle({
      x: frontX + 50,
      y: 190,
      width: 50,
      height: 30,
      color: rgb(1, 0, 0),
    });
    if (!options.frontOnly) {
      for (const x of [315, 345]) {
        page.drawLine({
          start: { x, y: 475 },
          end: { x, y: 498 },
          thickness: 0.3,
          color: rgb(0, 0, 0),
        });
        page.drawLine({
          start: { x, y: 2 },
          end: { x, y: 25 },
          thickness: 0.3,
          color: rgb(0, 0, 0),
        });
      }
    }
    if (options.guides) {
      for (const x of options.frontOnly
        ? [30, width - 30]
        : [295, 315, 345, 365])
        page.drawLine({
          start: { x, y: 0 },
          end: { x, y: 500 },
          thickness: 0.2,
          color: rgb(1, 0, 0),
        });
      for (const y of [30, 470])
        page.drawLine({
          start: { x: 0, y },
          end: { x: width, y },
          thickness: 0.2,
          color: rgb(1, 0, 0),
        });
      // A thick red strip is cover artwork even when it crosses the bleed.
      page.drawLine({
        start: { x: frontX + 120, y: 0 },
        end: { x: frontX + 120, y: 500 },
        thickness: 8,
        color: rgb(1, 0, 0),
      });
    }
    if (options.rotate) page.setRotation(degrees(options.rotate));
  }
  const pdf = await doc.save();
  if (!options.bytes) return pdf;
  const original = Buffer.from(pdf);
  const trailer = original.subarray(original.lastIndexOf("startxref"));
  return Buffer.concat([
    original,
    Buffer.alloc(options.bytes - original.length - trailer.length, 0x20),
    trailer,
  ]);
}

/**
 * A full wrap with crop marks only (no fold marks), like an InDesign export
 * with "Crop Marks" but not "Bleed Marks": back | spine | front.
 */
export async function foldlessWrapPdf({
  front,
  height,
  spine,
  spineText = true,
  outlinedSpine = false,
  wraparoundArt = false,
}: {
  front: number;
  height: number;
  spine: number;
  spineText?: boolean;
  /** A spine title drawn as shapes, as when fonts are outlined. */
  outlinedSpine?: boolean;
  /** Stripes across back, spine and front: artwork, not a spine title. */
  wraparoundArt?: boolean;
}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bleed = 9,
    slug = 30,
    width = front * 2 + spine;
  const page = doc.addPage([width + slug * 2, height + slug * 2]);
  page.setBleedBox(
    slug - bleed,
    slug - bleed,
    width + bleed * 2,
    height + bleed * 2,
  );
  page.setTrimBox(slug, slug, width, height);
  const band = (x: number, w: number, color: ReturnType<typeof rgb>) =>
    page.drawRectangle({
      x,
      y: slug - bleed,
      width: w,
      height: height + bleed * 2,
      color,
    });
  band(slug - bleed, width + bleed * 2, rgb(0.55, 0.78, 0.27));
  // One dark band across the back edge, the spine and the front's own strip,
  // so the artwork shows no edge at either fold.
  const spineX = slug + front;
  band(spineX - 30, spine + 60, rgb(0.1, 0.1, 0.1));
  if (spineText)
    page.drawText("SPINE TITLE", {
      x: spineX + spine / 2 - 3.5,
      y: slug + height - 40,
      size: 8,
      font,
      color: rgb(1, 1, 1),
      rotate: degrees(-90),
    });
  if (outlinedSpine)
    for (let i = 0; i < 12; i++)
      page.drawRectangle({
        x: spineX + spine / 2 - 6,
        y: slug + height - 60 - i * 14,
        width: 12,
        height: 8,
        color: rgb(1, 1, 1),
      });
  if (wraparoundArt)
    for (let y = slug; y < slug + height; y += 12)
      page.drawRectangle({
        x: slug - bleed,
        y,
        width: width + bleed * 2,
        height: 5,
        color: rgb(0.9, 0.2, 0.1),
      });
  page.drawText("FRONT", {
    x: spineX + spine + 50,
    y: slug + height / 2,
    size: 24,
    font,
    color: rgb(1, 1, 1),
  });
  // Registration targets at the centre, outside the trim (not fold marks).
  for (const y of [8, height + slug * 2 - 8])
    page.drawCircle({
      x: slug + width / 2,
      y,
      size: 4,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.5,
    });
  return doc.save();
}
