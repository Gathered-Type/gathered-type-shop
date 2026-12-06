import sharp from "sharp";
import path from "node:path";
import { stat } from "node:fs/promises";
import { newestFirst } from "@/domain/catalog";
import type { Locale, Product } from "@/domain/types";
export type FeaturedBook = Product & {
  imageBackground: string;
  imageAccent: string;
  imageFit: number;
};
export type ImageColors = { background: string; accent: string; fit: number };
export const FEATURED_BOOKS = 5;
const samples = new Map<string, { mtime: number; colors: ImageColors }>();
const fallback: ImageColors = {
  background: "#ebebeb",
  accent: "#cf4c28",
  fit: 1,
};
const hex = (rgb: number[]) =>
  "#" + rgb.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
/**
 * The most common saturated colour that differs from the photo's ground, for
 * the homepage glow. Pixels are RGB(A) samples of the whole product photo.
 */
export function accentColor(
  data: Uint8Array,
  channels: number,
  ground: number[],
): string | null {
  const bins = new Map<
    string,
    { weight: number; n: number; rgb: [number, number, number] }
  >();
  for (let o = 0; o + 2 < data.length; o += channels) {
    const r = data[o],
      g = data[o + 1],
      b = data[o + 2];
    if (
      Math.abs(r - ground[0]) +
        Math.abs(g - ground[1]) +
        Math.abs(b - ground[2]) <
      60
    )
      continue;
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      saturation = max ? (max - min) / max : 0;
    if (saturation < 0.35 || max < 60 || max > 250) continue;
    const key = `${r >> 5},${g >> 5},${b >> 5}`,
      bin = bins.get(key) || { weight: 0, n: 0, rgb: [0, 0, 0] };
    bin.weight += 1 + saturation;
    bin.n += 1;
    bin.rgb[0] += r;
    bin.rgb[1] += g;
    bin.rgb[2] += b;
    bins.set(key, bin);
  }
  const best = [...bins.values()].sort((a, b) => b.weight - a.weight)[0];
  return best ? hex(best.rgb.map((v) => v / best.n)) : null;
}
/**
 * How far a square product photo can be enlarged inside its frame while the
 * whole book stays visible: the subject (pixels unlike the ground) may grow to
 * fill `target` of the frame, never beyond `max`, and is never shrunk.
 */
export function subjectFit(
  data: Uint8Array,
  channels: number,
  size: number,
  ground: number[],
  target = 0.9,
  max = 1.3,
) {
  // Count clearly different pixels per row and column; faint vignettes and soft shadows stay below the bar.
  const rows = new Array<number>(size).fill(0),
    cols = new Array<number>(size).fill(0);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * channels;
      if (
        Math.abs(data[o] - ground[0]) +
          Math.abs(data[o + 1] - ground[1]) +
          Math.abs(data[o + 2] - ground[2]) >=
        60
      ) {
        rows[y]++;
        cols[x]++;
      }
    }
  const edges = (counts: number[]) => {
    const bar = Math.max(2, Math.max(...counts) * 0.2),
      first = counts.findIndex((n) => n >= bar);
    return first < 0
      ? null
      : [
          first,
          counts.length - 1 - [...counts].reverse().findIndex((n) => n >= bar),
        ];
  };
  const x = edges(cols),
    y = edges(rows);
  if (!x || !y) return 1;
  // The photo is centred in its frame, so the subject's furthest edge from the centre decides.
  const half = size / 2,
    reach =
      Math.max(half - x[0], x[1] + 1 - half, half - y[0], y[1] + 1 - half) /
      half;
  return Math.round(Math.min(max, Math.max(1, target / reach)) * 100) / 100;
}
export async function imageColors(url: string): Promise<ImageColors> {
  let file: string;
  if (/^\/legacy-media\/[a-f0-9]{64}\.(webp|png|jpe?g|avif)$/i.test(url))
    file = path.join(process.cwd(), "public", url);
  else if (
    url.startsWith("/api/media/file/") &&
    /^[a-z0-9_.-]+$/i.test(url.slice("/api/media/file/".length))
  )
    file = path.join(
      process.cwd(),
      "media",
      url.slice("/api/media/file/".length),
    );
  else return fallback;
  try {
    // Public images and the media volume are runtime assets, not source dependencies.
    const info = await stat(/* turbopackIgnore: true */ file),
      old = samples.get(file);
    if (old?.mtime === info.mtimeMs) return old.colors;
    const { data, info: raw } = await sharp(file, {
      limitInputPixels: 100_000_000,
    })
      .flatten({ background: "#ffffff" })
      .resize(32, 32, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const corners = [
        [1, 1],
        [30, 1],
        [1, 30],
        [30, 30],
        [16, 1],
      ],
      rgb = [0, 1, 2].map(
        (c) =>
          corners
            .map(([x, y]) => data[(y * raw.width + x) * raw.channels + c])
            .sort((a, b) => a - b)[2],
      );
    const colors = {
      background: hex(rgb),
      accent: accentColor(data, raw.channels, rgb) || fallback.accent,
      fit: subjectFit(data, raw.channels, raw.width, rgb),
    };
    if (samples.size >= 64) samples.delete(samples.keys().next().value!);
    samples.set(file, { mtime: info.mtimeMs, colors });
    return colors;
  } catch {
    return fallback;
  }
}
export async function imageBackground(url: string): Promise<string> {
  return (await imageColors(url)).background;
}
export async function featuredBooks(
  products: Product[],
  locale: Locale,
): Promise<FeaturedBook[]> {
  return Promise.all(
    products
      .filter((p) => p.images.length && !p.homeHidden?.includes(locale))
      .sort((a, b) => newestFirst(a, b, locale))
      .slice(0, FEATURED_BOOKS)
      .map(async (p) => {
        const colors = await imageColors(p.images[0]);
        return {
          ...p,
          imageBackground: colors.background,
          imageAccent: colors.accent,
          imageFit: colors.fit,
        };
      }),
  );
}
