/**
 * Store photos ("mockups") made from a flat front cover.
 * The ids match runtime packs under `mockups/templates/<id>`.
 */
export type Binding = "paperback" | "hardcover" | "cloth" | "booklet";
export type MockupTemplate = {
  id: string;
  name: string;
  description: string;
  binding: Binding;
  /** Width / height of the cover the template expects. */
  aspect: number;
  /** The page-count band the photo suits (see `pageBand`). */
  thickness: "booklet" | "thin" | "thick";
  /** The photo shows a printed spine. */
  spine: boolean;
};

export const bindings: { value: Binding; label: string; hint: string }[] = [
  { value: "paperback", label: "Paperback", hint: "A soft, printed cover." },
  {
    value: "hardcover",
    label: "Hardcover",
    hint: "A rigid printed cover, such as a picture book.",
  },
  {
    value: "cloth",
    label: "Cloth-bound",
    hint: "A hardcover with a fabric texture showing through.",
  },
  {
    value: "booklet",
    label: "Stapled booklet",
    hint: "A thin booklet or magazine.",
  },
];

/** Soft covers with this many pages or fewer suit the stapled booklet photo. */
export const BOOKLET_PAGES = 60;
/** Books with this many pages or fewer suit the slim photos. */
export const THIN_PAGES = 100;

export function pageBand(pages?: number) {
  if (!pages || pages < 1) return undefined;
  return pages <= BOOKLET_PAGES
    ? "booklet"
    : pages <= THIN_PAGES
      ? "thin"
      : "thick";
}

/** Bindings that photograph alike: a near miss costs less than a far one. */
const similar = (a: Binding, b: Binding) =>
  (a === "hardcover" && b === "cloth") ||
  (a === "cloth" && b === "hardcover") ||
  (a === "paperback" && b === "booklet") ||
  (a === "booklet" && b === "paperback");
const soft = (b: Binding) => b === "paperback" || b === "booklet";
const bandOrder = { booklet: 0, thin: 1, thick: 2 };

/**
 * Templates ranked for a book: the binding first, then the page count, then
 * the closest starting shape. For a paperback (or no binding) the page count
 * picks the photo: 60 or fewer pages the stapled booklet, up to 100 the thin
 * paperback, more the usual paperback. Each style adapts to the actual cover
 * proportions; shape preference never overrides binding or page count.
 */
export function rankMockupTemplates(
  {
    binding,
    pages,
    aspect,
  }: { binding?: Binding; pages?: number; aspect?: number },
  templates: MockupTemplate[],
) {
  // A stapled booklet stays a booklet whatever its page count.
  const band = binding === "booklet" ? "booklet" : pageBand(pages);
  const scored = templates.map((template, index) => {
    let cost = 0;
    if (!binding) {
      // Most of the shop's books are paperbacks.
      if (!soft(template.binding)) cost += 1;
    } else if (template.binding !== binding) {
      // The page count chooses between the paperback and booklet photos.
      const byPages =
        binding === "paperback" && template.binding === "booklet" && band;
      if (!byPages) cost += similar(binding, template.binding) ? 3 : 6;
    }
    if (band) {
      // Hardcover photos come thin or thick; a short hardcover is thin.
      const wanted =
        !soft(template.binding) && band === "booklet" ? "thin" : band;
      cost += Math.abs(bandOrder[template.thickness] - bandOrder[wanted]) * 2;
    }
    if (aspect && aspect > 0)
      cost +=
        (Math.abs(Math.log(aspect / template.aspect)) /
          (1 + Math.abs(Math.log(aspect / template.aspect)))) *
        0.25;
    return { template, cost, index };
  });
  return scored
    .sort((a, b) => a.cost - b.cost || a.index - b.index)
    .map(({ template }) => template);
}

/** What the renderer reports about one mockup (see mockups/renderer). */
export type MockupReport = {
  template: string;
  width: number;
  height: number;
  trimmed: [number, number, number, number] | null;
  front: {
    source: [number, number];
    cropped_percent: number;
    low_resolution: boolean;
  };
  spine: {
    source: [number, number];
    cropped_percent: number;
    low_resolution: boolean;
  } | null;
  spine_generated: boolean;
  proportions?: {
    source_aspect: number;
    template_aspect: number;
    front_quad: [number, number][];
  } | null;
  ms: number;
  peak_rss_mb: number;
};

/** Staff-facing notes about a finished mockup. */
export function mockupNotes(report: MockupReport, template: MockupTemplate) {
  const notes: string[] = [];
  if (report.trimmed)
    notes.push("A plain white margin around the cover was removed.");
  if (
    report.proportions &&
    Math.abs(
      report.proportions.source_aspect / report.proportions.template_aspect - 1,
    ) > 0.01
  )
    notes.push(
      "The book shape matches the original cover’s proportions. The full cover is preserved.",
    );
  if (report.front.low_resolution)
    notes.push(
      "The cover image is small for this photo and may look soft. Use a larger file if you have one.",
    );
  if (template.spine && report.spine_generated)
    notes.push(
      "The spine uses a plain colour from the cover’s left edge. Choose a spine image to show printed spine text.",
    );
  return notes;
}

/**
 * A store photo this editor generated (`<slug>-store-photo.jpg`, or the
 * numbered name Media gives a repeat). It is never a flat cover, and a new
 * photo replaces it.
 */
export function isStorePhoto(url: string) {
  return /-store-photo(?:-\d+)?\.jpe?g$/i.test(url.split(/[?#]/)[0]);
}

/**
 * Width / height of a cover image after the plain white margin the renderer
 * trims (see `trim` in mockups/renderer/src/cover.rs), so the suggested style
 * matches the photographed shape. `rgba` is canvas image data.
 */
export function coverAspect(rgba: ArrayLike<number>, w: number, h: number) {
  const whole = w / h;
  if (w < 16 || h < 16) return whole;
  const at = (x: number, y: number) => (y * w + x) * 4;
  const bg = [0, 1, 2].map((c) => rgba[c]);
  if (bg.some((v) => v < 225)) return whole;
  const near = (i: number) =>
    [0, 1, 2].every((c) => Math.abs(rgba[i + c] - bg[c]) <= 24);
  if (
    ![
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
    ].every(([x, y]) => near(at(x, y)))
  )
    return whole;
  const offRow = (y: number) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (!near(at(x, y))) n++;
    return n;
  };
  const offCol = (x: number) => {
    let n = 0;
    for (let y = 0; y < h; y++) if (!near(at(x, y))) n++;
    return n;
  };
  let t = 0,
    b = h,
    l = 0,
    r = w;
  while (t < h && offRow(t) <= w / 100) t++;
  while (b > t && offRow(b - 1) <= w / 100) b--;
  while (l < w && offCol(l) <= h / 100) l++;
  while (r > l && offCol(r - 1) <= h / 100) r--;
  if (b <= t + 16 || r <= l + 16 || (r - l) * (b - t) < (w * h) / 4)
    return whole;
  return (r - l) / (b - t);
}
