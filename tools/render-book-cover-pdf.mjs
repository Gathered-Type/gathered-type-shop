import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import {
  AnnotationMode,
  getDocument,
  OPS,
} from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const assets = path.dirname(require.resolve("pdfjs-dist/package.json"));
const multiply = (a, b) => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const bounds = (points) => [
  Math.min(...points.map((p) => p[0])),
  Math.min(...points.map((p) => p[1])),
  Math.max(...points.map((p) => p[0])),
  Math.max(...points.map((p) => p[1])),
];
const viewportPoint = (view, x, y) => {
  const m = view.transform;
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
};
function straightSegments(paths) {
  const lines = [];
  for (const data of paths || []) {
    if (!ArrayBuffer.isView(data)) return [];
    let point, start;
    for (let i = 0; i < data.length;) {
      const op = data[i++];
      if (op === 0) {
        point = [data[i++], data[i++]];
        start = point;
      } else if (op === 1 && point) {
        const next = [data[i++], data[i++]];
        lines.push([point, next]);
        point = next;
      } else if (op === 4 && point && start) {
        lines.push([point, start]);
        point = start;
      } else return [];
    }
  }
  return lines;
}

function printingGuides(ops, viewport, trim) {
  let state = { matrix: [1, 0, 0, 1, 0, 0], stroke: "#000000", width: 1 };
  const stack = [],
    folds = [],
    skip = new Set();
  const [left, top, right, bottom] = trim;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i],
      args = ops.argsArray[i];
    if (
      fn === OPS.save ||
      fn === OPS.paintFormXObjectBegin ||
      fn === OPS.beginGroup
    ) {
      stack.push({ ...state, matrix: [...state.matrix] });
      const matrix =
        fn === OPS.paintFormXObjectBegin
          ? args[0]
          : fn === OPS.beginGroup
            ? args[0]?.matrix
            : null;
      if (matrix) state.matrix = multiply(state.matrix, matrix);
    } else if (
      fn === OPS.restore ||
      fn === OPS.paintFormXObjectEnd ||
      fn === OPS.endGroup
    ) {
      state = stack.pop() || state;
    } else if (fn === OPS.transform)
      state.matrix = multiply(state.matrix, args);
    else if (fn === OPS.setStrokeRGBColor) state.stroke = args[0];
    else if (fn === OPS.setLineWidth) state.width = args[0];
    else if (fn === OPS.setGState) {
      for (const [name, value] of args[0])
        if (name === "LW") state.width = value;
    } else if (
      fn === OPS.constructPath &&
      [OPS.stroke, OPS.closeStroke].includes(args[0]) &&
      args[2]
    ) {
      const b = args[2],
        m = state.matrix;
      const segments = straightSegments(args[1]);
      let guideSegments = 0;
      for (const segment of segments.length
        ? segments
        : [
            [
              [b[0], b[1]],
              [b[2], b[3]],
            ],
          ]) {
        const points = segment.map(([x, y]) =>
          viewportPoint(
            viewport,
            m[0] * x + m[2] * y + m[4],
            m[1] * x + m[3] * y + m[5],
          ),
        );
        const [x1, y1, x2, y2] = bounds(points);
        const color = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(
          state.stroke || "",
        );
        const red =
          color &&
          parseInt(color[1], 16) > 220 &&
          parseInt(color[2], 16) < 85 &&
          parseInt(color[3], 16) < 85;
        const thinRed =
          red &&
          state.width *
            Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])) <=
            1.5;
        const vertical = x2 - x1 < 0.5,
          horizontal = y2 - y1 < 0.5;
        const spansHeight = y1 < top - 1 && y2 > bottom + 1;
        const spansWidth = x1 < left - 1 && x2 > right + 1;
        if (
          thinRed &&
          ((vertical && spansHeight) || (horizontal && spansWidth))
        )
          guideSegments++;
        const outside = y2 <= top + 0.5 || y1 >= bottom - 0.5;
        const x = (x1 + x2) / 2,
          middle = (left + right) / 2;
        if (
          vertical &&
          Math.abs(x - middle) < (right - left) * 0.12 &&
          ((thinRed && spansHeight) || (outside && y2 - y1 >= 6))
        )
          folds.push(x);
      }
      if (guideSegments && guideSegments === (segments.length || 1))
        skip.add(i);
    }
  }
  const middle = (left + right) / 2;
  const before = folds
    .filter((x) => x < middle - 0.75)
    .sort((a, b) => b - a)[0];
  const after = folds.filter((x) => x > middle + 0.75).sort((a, b) => a - b)[0];
  return {
    skip,
    folds: before !== undefined && after !== undefined ? [before, after] : null,
  };
}

// Common front trims (width × height, inches). A full wrap without fold marks
// is two fronts plus a centred spine, so a matching height gives the spine.
const STANDARD_TRIMS = [
  [4, 6],
  [4, 7],
  [4.13, 5.83],
  [4.25, 6.87],
  [4.25, 7],
  [4.37, 7],
  [4.72, 7.48],
  [5, 7],
  [5, 8],
  [5.06, 7.81],
  [5.25, 8],
  [5.5, 8.25],
  [5.5, 8.5],
  [5.83, 8.27],
  [6, 8],
  [6, 9],
  [6.14, 9.21],
  [6.69, 9.61],
  [7, 9],
  [7, 10],
  [7.44, 9.69],
  [7.5, 9.25],
  [8, 8],
  [8, 10],
  [8.25, 8.25],
  [8.25, 11],
  [8.27, 11.69],
  [8.5, 8.5],
  [8.5, 11],
  [8.25, 6],
  [10, 8],
  [11, 8.5],
].map(([w, h]) => [w * 72, h * 72]);

/** Horizontal extent of vertical (rotated) text running down the centre. */
async function spineText(page, view, trim) {
  const [left, top, right, bottom] = trim;
  const middle = (left + right) / 2;
  let x0 = Infinity,
    x1 = -Infinity;
  for (const item of (await page.getTextContent()).items) {
    const [a, b, c, d, e, f] = item.transform || [];
    const size = Math.hypot(c, d);
    if (!item.str?.trim() || !size || Math.abs(b) <= Math.abs(a) * 4) continue;
    const advance = Math.hypot(a, b);
    const corners = [];
    for (const s of [0, item.width / advance])
      for (const t of [-0.3, 1.05])
        corners.push(viewportPoint(view, e + a * s + c * t, f + b * s + d * t));
    const [bx0, by0, bx1, by1] = bounds(corners);
    const x = (bx0 + bx1) / 2;
    if (
      Math.abs(x - middle) > (right - left) * 0.12 ||
      by1 < top ||
      by0 > bottom
    )
      continue;
    x0 = Math.min(x0, bx0);
    x1 = Math.max(x1, bx1);
  }
  return x1 > x0 ? Math.max(middle - x0, x1 - middle) : 0;
}

/**
 * Half-width (in canvas pixels) of lettering centred on the rendered wrap:
 * a spine title drawn as outlines or an image. Artwork running across the
 * whole centre is not a spine and gives 0.
 */
function inkedSpine(context, w, h, scale) {
  const middle = w / 2,
    reach = Math.round(w * 0.06),
    x0 = Math.max(0, Math.floor(middle - reach)),
    x1 = Math.min(w, Math.ceil(middle + reach));
  const data = context.getImageData(x0, 0, x1 - x0, h).data,
    stride = (x1 - x0) * 4,
    ink = new Uint16Array(x1 - x0);
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < x1 - x0; x++) {
      const o = y * stride + x * 4,
        p = o + stride;
      if (
        Math.abs(data[o] - data[p]) +
          Math.abs(data[o + 1] - data[p + 1]) +
          Math.abs(data[o + 2] - data[p + 2]) >
        120
      )
        ink[x]++;
    }
  const inked = (x) => ink[x - x0] >= 6,
    gap = 2 * scale,
    centre = Math.round(middle);
  let start = -1;
  for (let x = centre; x < Math.min(x1, centre + gap) && start < 0; x++)
    if (inked(x)) start = x;
  for (let x = centre; x >= Math.max(x0, centre - gap) && start < 0; x--)
    if (inked(x)) start = x;
  if (start < 0) return 0;
  const reachOut = (step) => {
    let last = start;
    for (
      let x = start;
      x >= x0 && x < x1 && Math.abs(x - last) <= gap;
      x += step
    )
      if (inked(x)) last = x;
    return Math.abs(last - start) >= reach - gap - 1
      ? Infinity
      : Math.abs(last - middle);
  };
  // Lettering is centred on the spine; the nearer edge resists front artwork
  // that starts right at the fold.
  const half = Math.min(reachOut(-1), reachOut(1));
  return Number.isFinite(half) ? half : 0;
}

/**
 * Spine edges for a full wrap without fold marks: a standard trim that holds
 * the spine lettering, else just outside it, else the centre (no spine).
 */
async function estimatedFolds(page, view, trim, inked = 0) {
  const [left, top, right, bottom] = trim;
  const width = right - left,
    height = bottom - top,
    middle = (left + right) / 2;
  const text = Math.max(await spineText(page, view, trim), inked);
  const spines = STANDARD_TRIMS.filter(([, h]) => Math.abs(h - height) <= 2)
    .map(([w]) => width - 2 * w)
    .filter(
      (spine) =>
        spine >= -1 &&
        (text ? spine / 2 >= text - 0.5 && spine <= 216 : spine <= 21.6),
    )
    .sort((a, b) => a - b);
  const half = spines.length ? Math.max(0, spines[0] / 2) : text ? text + 1 : 0;
  return [middle - half, middle + half];
}

export async function renderPdfCover(input, pageNumber = 1) {
  const bytes = new Uint8Array(await readFile(input));
  if (
    bytes.length > 20 * 1024 * 1024 ||
    !Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from("%PDF-"))
  )
    throw Error("invalid_pdf");
  const metadata = await PDFDocument.load(bytes, { updateMetadata: false });
  const count = metadata.getPageCount();
  if (
    count > 20 ||
    pageNumber < 1 ||
    pageNumber > count ||
    !Number.isInteger(pageNumber)
  )
    throw Error("pdf_pages");
  const task = getDocument({
    data: bytes,
    cMapUrl: assets + "/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: assets + "/standard_fonts/",
    wasmUrl: assets + "/wasm/",
    iccUrl: assets + "/iccs/",
    useSystemFonts: false,
    useWorkerFetch: false,
    enableXfa: false,
    stopAtErrors: true,
    maxImageSize: 25_000_000,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    const page = await document.getPage(pageNumber);
    const box = metadata.getPage(pageNumber - 1).getTrimBox();
    const raw = [
      Math.max(box.x, page.view[0]),
      Math.max(box.y, page.view[1]),
      Math.min(box.x + box.width, page.view[2]),
      Math.min(box.y + box.height, page.view[3]),
    ];
    if (
      raw.some((v) => !Number.isFinite(v)) ||
      raw[2] - raw[0] < 36 ||
      raw[3] - raw[1] < 36
    )
      throw Error("invalid_pdf");
    const view = page.getViewport({ scale: 1 });
    const screen = [
      ...viewportPoint(view, raw[0], raw[1]),
      ...viewportPoint(view, raw[2], raw[3]),
    ];
    const trim = [
      Math.min(screen[0], screen[2]),
      Math.min(screen[1], screen[3]),
      Math.max(screen[0], screen[2]),
      Math.max(screen[1], screen[3]),
    ];
    const width = trim[2] - trim[0],
      height = trim[3] - trim[1];
    if (width / height < 0.15 || width / height > 6) throw Error("invalid_pdf");
    const ops = await page.getOperatorList({
      annotationMode: AnnotationMode.DISABLE,
    });
    const guides = printingGuides(ops, view, trim);
    const scale = 3200 / Math.max(width, height);
    const w = Math.ceil(width * scale),
      h = Math.ceil(height * scale);
    const canvas = document.canvasFactory.create(w, h);
    // Display and inspection operator lists have different intents and may
    // have different indices. Filter the actual streamed rendering list.
    let renderedLength = -1,
      renderedGuides = new Set();
    await page.render({
      canvasContext: canvas.context,
      viewport: page.getViewport({ scale }),
      transform: [1, 0, 0, 1, -trim[0] * scale, -trim[1] * scale],
      annotationMode: AnnotationMode.DISABLE,
      operationsFilter: (i, list) => {
        if (list.fnArray.length !== renderedLength) {
          renderedLength = list.fnArray.length;
          renderedGuides = printingGuides(list, view, trim).skip;
        }
        return !renderedGuides.has(i);
      },
    }).promise;
    const spread = width / height > 1.05;
    // Without fold marks, estimate the spine so the front excludes it.
    const folds =
      guides.folds ||
      (spread
        ? await estimatedFolds(
            page,
            view,
            trim,
            inkedSpine(canvas.context, w, h, scale) / scale,
          )
        : null);
    const fold = folds?.map((x) => (x - trim[0]) * scale) || [w / 2, w / 2];
    const front = spread
      ? { x: fold[1], y: 0, width: w - fold[1], height: h }
      : { x: 0, y: 0, width: w, height: h };
    const back = spread ? { x: 0, y: 0, width: fold[0], height: h } : null;
    const spine =
      spread && fold[1] - fold[0] >= 8
        ? { x: fold[0], y: 0, width: fold[1] - fold[0], height: h }
        : null;
    return {
      image: canvas.canvas.toDataURL("image/png"),
      width: w,
      height: h,
      page: pageNumber,
      pages: count,
      layout: spread ? "spread-right" : "front",
      front,
      back,
      spine,
      notes: [
        ...(raw.some((v, i) => Math.abs(v - page.view[i]) > 0.5)
          ? ["Print trim and bleed removed."]
          : []),
        ...(guides.skip.size ? ["Full-page red print guides removed."] : []),
        ...(spread && !guides.folds
          ? [
              "The PDF has no fold marks, so the front cover was found from its layout. Check the selected front cover.",
            ]
          : []),
      ],
    };
  } finally {
    await task.destroy();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const result = await renderPdfCover(
      process.argv[2],
      Number(process.argv[4] || 1),
    );
    await writeFile(process.argv[3], JSON.stringify(result));
  } catch (e) {
    process.stderr.write(
      ["pdf_pages", "invalid_pdf"].includes(e.message)
        ? e.message
        : "unreadable_pdf",
    );
    process.exitCode = 1;
  }
}
