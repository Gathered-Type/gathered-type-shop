import brand from "./brand.json" with { type: "json" };

const prefix =
  brand.shortName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "shop";

export function brandFilename(suffix: string) {
  return `${prefix}-${suffix}`;
}
