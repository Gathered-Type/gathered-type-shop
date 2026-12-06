import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Actor } from "@/domain/types";
import {
  contentToText,
  textToContent,
  type ContentNode,
} from "@/domain/content";
import { ShopError, requireRole } from "./auth";
import { pool } from "./db";
// The shop's content pages (privacy, returns and so on), edited in the
// workspace in both languages.
const LOCALES = ["en", "km"] as const;
async function payload() {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import("payload"),
    import("@/payload.config"),
  ]);
  return getPayload({ config });
}
type Localized<T> = Partial<Record<(typeof LOCALES)[number], T>>;
export async function listPages(a: Actor) {
  requireRole(a, ["admin", "manager"]);
  const p = await payload();
  const { docs } = await p.find({
    collection: "pages",
    locale: "all",
    pagination: false,
    sort: "slug",
    depth: 0,
    overrideAccess: true,
  });
  return docs.map((d: any) => {
    const title = (d.title || {}) as Localized<string>,
      body = (d.body || {}) as Localized<string>,
      content = (d.bodyContent || {}) as Localized<ContentNode[]>;
    const text = (l: (typeof LOCALES)[number]) =>
      content[l]?.length ? contentToText(content[l]) : body[l] || "";
    return {
      id: String(d.id),
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      slug: d.slug as string,
      published: Boolean(d.published),
      title: { en: title.en || "", km: title.km || "" },
      body: { en: text("en"), km: text("km") },
      // Editing a formatted page's text replaces its original formatting.
      formatted: {
        en: Boolean(content.en?.length),
        km: Boolean(content.km?.length),
      },
    };
  });
}
const pageInput = z.object({
  id: z.string().min(1).optional(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(120)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, numbers, - or _"),
  published: z.boolean(),
  title: z.object({
    en: z.string().trim().max(300),
    km: z.string().trim().max(300),
  }),
  body: z.object({ en: z.string().max(100_000), km: z.string().max(100_000) }),
  // Only a language whose text was edited is rewritten.
  edited: z.object({ en: z.boolean(), km: z.boolean() }),
});
export async function savePage(a: Actor, data: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = pageInput.parse(data);
  if (!d.title.en && !d.title.km)
    throw new ShopError("Enter a title in at least one language", 400);
  const p = await payload();
  const clash = await p.find({
    collection: "pages",
    where: { slug: { equals: d.slug } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  if (clash.docs.length && String(clash.docs[0].id) !== d.id)
    throw new ShopError("Another page already uses that address", 409);
  let id = d.id;
  for (const locale of LOCALES) {
    const fields: Record<string, unknown> = {
      slug: d.slug,
      published: d.published,
      title: d.title[locale] || d.title.en || d.title.km,
      ...(d.edited[locale] || !id
        ? { body: d.body[locale], bodyContent: textToContent(d.body[locale]) }
        : {}),
    };
    if (!id)
      id = String(
        (
          await p.create({
            collection: "pages",
            locale,
            data: fields as any,
            overrideAccess: true,
          })
        ).id,
      );
    else
      await p.update({
        collection: "pages",
        id,
        locale,
        data: fields as any,
        overrideAccess: true,
      });
  }
  await pool.query("INSERT INTO shop.audit VALUES($1,$2,$3,$4,$5,now())", [
    randomUUID(),
    a.id,
    d.id ? "page-update" : "page-create",
    id,
    JSON.stringify({ slug: d.slug, published: d.published, edited: d.edited }),
  ]);
  return { id };
}
