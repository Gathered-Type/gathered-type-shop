import { expect, it } from "vitest";
import { acceptsFile } from "../../src/components/ui/file-dropzone";

it("matches dropped files against an accept list as the file picker does", () => {
  const covers = "image/jpeg,image/png,image/webp,image/avif,image/gif";
  expect(acceptsFile({ name: "Cover.PNG", type: "image/png" }, covers)).toBe(
    true,
  );
  expect(
    acceptsFile({ name: "cover.svg", type: "image/svg+xml" }, covers),
  ).toBe(false);
  expect(acceptsFile({ name: "notes.txt", type: "text/plain" }, covers)).toBe(
    false,
  );
  // Extensions cover files whose type the system leaves blank.
  const pdf = "application/pdf,.pdf";
  expect(acceptsFile({ name: "Book.PDF", type: "" }, pdf)).toBe(true);
  expect(
    acceptsFile({ name: "book.pdf.zip", type: "application/zip" }, pdf),
  ).toBe(false);
  expect(
    acceptsFile({ name: "till.json", type: "" }, "application/json,.json"),
  ).toBe(true);
  // Wildcards and no restriction.
  expect(acceptsFile({ name: "a.heic", type: "image/heic" }, "image/*")).toBe(
    true,
  );
  expect(acceptsFile({ name: "a.mp3", type: "audio/mpeg" }, "image/*")).toBe(
    false,
  );
  expect(acceptsFile({ name: "anything", type: "" })).toBe(true);
});
