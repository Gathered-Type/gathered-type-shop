import installation from "./installation.json";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import { z } from "zod";
import {
  mockupNotes,
  type MockupTemplate,
  type MockupReport,
} from "@/domain/book-mockups";

export const mockupTemplates = installation.site.mockupTemplates as MockupTemplate[];
import type { Actor } from "@/domain/types";
import { requireRole, ShopError } from "./auth";

/**
 * Store photos from a flat cover. The Rust renderer (mockups/renderer) runs
 * as a short-lived child process, one render at a time, so the shop server
 * keeps no renderer memory between uses. See README.md for build instructions.
 */
const RENDER_TIMEOUT_MS = 30_000;
const MAX_WAITING = 3;
/** Longest side passed to the renderer; covers are shown at most ~1,400 px. */
const COVER_MAX_PX = 2400;
const COVER_MIN_PX = 400;

// Paths here are runtime data, not server code: the ignore comments keep
// Next's output file tracing from copying uploads or packs into the build.

/** `mockups/` holds `templates/` and, in the image, `bin/bookmock`. */
export function mockupsDir() {
  const candidates = [
    process.env.BOOKMOCK_DIR,
    path.resolve(/* turbopackIgnore: true */ "mockups"),
    // The standalone server runs from .next/standalone.
    path.resolve(/* turbopackIgnore: true */ "../../mockups"),
  ].filter(Boolean) as string[];
  return (
    candidates.find((dir) =>
      existsSync(/* turbopackIgnore: true */ path.join(dir, "templates")),
    ) || candidates[0]
  );
}
function rendererPath() {
  return (
    process.env.BOOKMOCK_BIN ||
    path.join(/* turbopackIgnore: true */ mockupsDir(), "bin/bookmock")
  );
}

function installed(templates: MockupTemplate[]) {
  const directory = mockupsDir();
  return templates.filter(({ id }) =>
    existsSync(
      /* turbopackIgnore: true */ path.join(
        directory,
        "templates",
        id,
        "pack.json",
      ),
    ),
  );
}

export function availableMockupTemplates() {
  return existsSync(/* turbopackIgnore: true */ rendererPath())
    ? installed(mockupTemplates)
    : [];
}

export const mockupRequestSchema = z
  .object({
    template: z.string().max(100),
    cover: z.string().max(2000),
    spine: z.string().max(2000).optional(),
  })
  .strict();

/**
 * The file behind a book image URL: an upload in Payload's media directory
 * or an imported legacy cover. Anything else, including traversal, is refused.
 */
export function imageFile(url: string) {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url, "http://shop.invalid").pathname);
  } catch {
    throw new ShopError("Choose one of this book’s uploaded images.");
  }
  const roots: [string, string][] = [
    ["/api/media/file/", path.resolve(/* turbopackIgnore: true */ "media")],
    [
      "/legacy-media/",
      path.resolve(/* turbopackIgnore: true */ "public/legacy-media"),
    ],
  ];
  for (const [prefix, root] of roots) {
    if (!pathname.startsWith(prefix)) continue;
    const file = path.resolve(
      /* turbopackIgnore: true */ root,
      pathname.slice(prefix.length),
    );
    if (file.startsWith(root + path.sep) && !pathname.includes("\0"))
      return file;
  }
  throw new ShopError("Choose one of this book’s uploaded images.");
}

/** Orients, flattens transparency onto white and bounds the cover's size. */
async function prepare(file: string, out: string, minimum = COVER_MIN_PX) {
  let meta: Metadata;
  try {
    meta = await sharp(file, { limitInputPixels: 100_000_000 }).metadata();
  } catch {
    throw new ShopError(
      "That image could not be read. Upload the cover as a JPG, PNG or WebP file.",
    );
  }
  const [w, h] =
    (meta.orientation ?? 1) >= 5
      ? [meta.height, meta.width]
      : [meta.width, meta.height];
  if (!w || !h)
    throw new ShopError("That image could not be read. Try another file.");
  if (Math.min(w, h) < minimum)
    throw new ShopError(
      `This image is only ${w}×${h} pixels, too small for a store photo. Use an image at least ${minimum} pixels on its short side.`,
    );
  await sharp(file, { limitInputPixels: 100_000_000 })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({
      width: COVER_MAX_PX,
      height: COVER_MAX_PX,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png({ compressionLevel: 1 })
    .toFile(out);
}

function run(args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ rendererPath(), args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), RENDER_TIMEOUT_MS);
    child.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        e.code === "ENOENT"
          ? new ShopError(
              "Store photos are not available on this server yet: the mockup renderer is not installed.",
              503,
              "mockups_unavailable",
            )
          : e,
      );
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else {
        console.error(
          "Mockup render failed",
          signal || code,
          stderr.trim().slice(0, 500),
        );
        reject(
          new ShopError(
            signal
              ? "The store photo took too long. Try again."
              : "The store photo could not be made from this image. Try another file.",
            502,
            "mockup_failed",
          ),
        );
      }
    });
  });
}

let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

export async function renderMockup(
  actor: Actor,
  input: unknown,
): Promise<{ image: string; notes: string[]; report: MockupReport }> {
  requireRole(actor, ["admin", "manager"]);
  const request = mockupRequestSchema.parse(input);
  const template = installed(mockupTemplates).find(
    ({ id }) => id === request.template,
  );
  if (!template) throw new ShopError("Choose one of the store photo styles.");
  const cover = imageFile(request.cover);
  const spine = request.spine ? imageFile(request.spine) : undefined;
  for (const file of [cover, spine])
    if (
      file &&
      !(
        await stat(/* turbopackIgnore: true */ file).catch(() => null)
      )?.isFile()
    )
      throw new ShopError(
        "That image is no longer in the media library. Upload it again.",
      );
  if (waiting >= MAX_WAITING)
    throw new ShopError(
      "Other store photos are being made. Try again in a moment.",
      503,
      "mockups_busy",
    );
  waiting++;
  const job = queue.then(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "gathered-type-mockup-"));
    try {
      const args = [
        path.join(
          /* turbopackIgnore: true */ mockupsDir(),
          "templates",
          template.id,
        ),
        path.join(dir, "mockup.jpg"),
        "--front",
        path.join(dir, "cover.png"),
        "--quality",
        "90",
        "--report",
      ];
      await prepare(cover, path.join(dir, "cover.png"));
      if (spine) {
        await prepare(spine, path.join(dir, "spine.png"), 10);
        args.push("--spine", path.join(dir, "spine.png"));
      }
      const report = JSON.parse(await run(args)) as MockupReport;
      const image = await readFile(path.join(dir, "mockup.jpg"));
      return {
        image: `data:image/jpeg;base64,${image.toString("base64")}`,
        notes: mockupNotes(report, template),
        report,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => undefined);
  try {
    return await job;
  } finally {
    waiting--;
  }
}
