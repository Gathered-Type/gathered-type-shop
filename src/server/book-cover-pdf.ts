import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  COVER_PDF_MAX_BYTES,
  COVER_PDF_MAX_PAGES,
  type CoverPdf,
} from "@/domain/book-cover-pdf";
import type { Actor } from "@/domain/types";
import { requireRole, ShopError } from "./auth";

const TIMEOUT_MS = 45_000;
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

function processorPath() {
  return [
    path.resolve(/* turbopackIgnore: true */ "tools/render-book-cover-pdf.mjs"),
    path.resolve(
      /* turbopackIgnore: true */ "../../tools/render-book-cover-pdf.mjs",
    ),
  ].find((p) => existsSync(/* turbopackIgnore: true */ p));
}

function run(input: string, output: string, page: number) {
  const script = processorPath();
  if (!script)
    throw new ShopError(
      "PDF cover conversion is not available on this server.",
      503,
    );
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--max-old-space-size=256", script, input, output, String(page)],
      {
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          PATH: process.env.PATH,
          NODE_ENV: process.env.NODE_ENV || "production",
        },
      },
    );
    let error = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.stderr.on("data", (data) => {
      error = (error + data).slice(0, 1000);
    });
    child.once("error", () => {
      clearTimeout(timer);
      reject(
        new ShopError("PDF cover conversion could not start. Try again.", 503),
      );
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else
        reject(
          new ShopError(
            signal
              ? "The cover PDF took too long to convert. Try a smaller PDF."
              : error.includes("pdf_pages")
                ? `Choose an existing page in a cover PDF with at most ${COVER_PDF_MAX_PAGES} pages.`
                : "This cover PDF could not be read. Use an unlocked PDF or upload a cover image instead.",
            422,
            "cover_pdf_failed",
          ),
        );
    });
  });
}

export async function convertCoverPdf(
  actor: Actor,
  source: Uint8Array | (() => Promise<Uint8Array>),
  page = 1,
): Promise<CoverPdf> {
  requireRole(actor, ["admin", "manager"]);
  if (!Number.isInteger(page) || page < 1 || page > COVER_PDF_MAX_PAGES)
    throw new ShopError(
      `Choose a PDF page between 1 and ${COVER_PDF_MAX_PAGES}.`,
    );
  if (waiting >= 3)
    throw new ShopError(
      "Other cover PDFs are being converted. Try again in a moment.",
      503,
      "cover_pdf_busy",
    );
  waiting++;
  const work = queue.then(async () => {
    const bytes = typeof source === "function" ? await source() : source;
    if (bytes.byteLength > COVER_PDF_MAX_BYTES)
      throw new ShopError("Cover PDFs must be 20 MB or smaller.", 413);
    if (!Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from("%PDF-")))
      throw new ShopError("Choose a PDF file for the cover.", 415);
    const dir = await mkdtemp(path.join(tmpdir(), "gathered-type-cover-pdf-"));
    try {
      const input = path.join(dir, "cover.pdf"),
        output = path.join(dir, "result.json");
      await writeFile(input, bytes, { mode: 0o600 });
      await run(input, output, page);
      const result = JSON.parse(await readFile(output, "utf8")) as CoverPdf;
      if (
        !result.image?.startsWith("data:image/png;base64,") ||
        result.image.length > 24_000_000
      )
        throw new ShopError(
          "The cover PDF could not be converted to an image.",
          422,
        );
      return result;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = work.catch(() => undefined);
  try {
    return await work;
  } finally {
    waiting--;
  }
}
