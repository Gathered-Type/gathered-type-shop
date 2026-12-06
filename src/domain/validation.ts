import { z } from "zod";
import { canonicalStorefrontCode } from "./storefront-localization";
import type { ContentNode } from "./content";
import { resourceKey, resourceUrl } from "./book-resources";
export const bookResourceSchema = z.object({
  id: z.string().min(1).max(100),
  url: z
    .string()
    .max(4000)
    .refine(
      (url) => !!resourceUrl(url),
      "Choose an uploaded file or a public HTTP(S) link.",
    ),
  format: z.enum(["pdf", "audio"]),
  language: z.enum(["km", "en", "bilingual", "other", "unknown"]),
  kind: z.enum(["download", "full", "sample", "supplement"]),
  label: z
    .object({
      en: z.string().max(300).optional(),
      km: z.string().max(300).optional(),
    })
    .optional(),
  shops: z
    .array(z.enum(["en", "km"]))
    .min(1)
    .max(2),
});
const contentNode: z.ZodType<ContentNode> = z.lazy(() =>
  z.object({
    tag: z.string().max(30),
    text: z.string().max(100000).optional(),
    href: z.string().max(4000).optional(),
    src: z.string().max(4000).optional(),
    alt: z.string().max(1000).optional(),
    children: z.array(contentNode).max(1000).optional(),
  }),
);
const stockStatus = z.enum(["instock", "outofstock", "onbackorder"]).optional();
const minor = z.number().int().min(0).max(100_000_000);
const tender = z.object({ currency: z.enum(["USD", "KHR"]), amount: minor });
export const cashSchema = z.object({
  tenders: z.array(tender).min(1).max(8),
  change: z.array(tender).max(8),
  rate: z.number().int().min(1000).max(10000),
  version: z.string().max(100),
});
export const productSchema = z.object({
  id: z.string().min(1).max(100),
  sku: z.string().min(1).max(100),
  bookLanguage: z.string().max(100)
    .refine((code) => code === "bilingual" || canonicalStorefrontCode(code) === code,
      "Choose a valid book language.")
    .optional(),
  originalTitle: z.string().trim().max(500).optional(),
  ebookOnly: z.boolean().optional(),
  resources: z
    .array(bookResourceSchema)
    .max(30)
    .superRefine((items, ctx) => {
      const urls = new Set<string>(),
        ids = new Set<string>();
      items.forEach((r, i) => {
        if (ids.has(r.id))
          ctx.addIssue({
            code: "custom",
            path: [i, "id"],
            message: "Each file needs its own identifier.",
          });
        ids.add(r.id);
        if (!resourceUrl(r.url)) return;
        const key = resourceKey(r.url);
        if (urls.has(key))
          ctx.addIssue({
            code: "custom",
            path: [i, "url"],
            message:
              "This file is already listed. Use one entry and select its shops.",
          });
        urls.add(key);
      });
    })
    .optional(),
  preview: z
    .partialRecord(
      z.enum(["en", "km"]),
      z
        .string()
        .max(2000)
        .refine(
          (x) =>
            !x ||
            x.startsWith("/api/media/file/") ||
            x.startsWith("/legacy-media/") ||
            x.startsWith("/media/"),
          "Use an uploaded PDF URL",
        ),
    )
    .optional(),
  title: z.object({
    en: z.string().max(500).optional(),
    km: z.string().max(500).optional(),
  }),
  slug: z.object({
    en: z.string().max(300).optional(),
    km: z.string().max(300).optional(),
  }),
  description: z.object({
    en: z.string().max(100000).optional(),
    km: z.string().max(100000).optional(),
  }),
  storefrontCopy: z.record(
    z.string().max(100).refine(
      (code) => code !== "en" && code !== "km" && canonicalStorefrontCode(code) === code,
      "Use a canonical alternate storefront locale code",
    ),
    z.object({
      title: z.string().trim().max(500).optional(),
      description: z.string().trim().max(100000).optional(),
    }),
  ).optional(),
  content: z
    .partialRecord(z.enum(["en", "km"]), z.array(contentNode))
    .optional(),
  publishedAt: z
    .partialRecord(z.enum(["en", "km"]), z.string().max(50))
    .optional(),
  stockStatus,
  virtual: z.boolean().optional(),
  posProfiles: z
    .record(
      z.string(),
      z.object({
        priceEnabled: z.boolean(),
        taxEnabled: z.boolean(),
        posPrice: minor.nullable(),
        posTaxBps: z.number().int().min(0).max(10000),
        raw: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
  author: z.string().max(300),
  pages: z.number().int().min(1).max(10000).optional(),
  attributes: z.record(z.string(), z.string()).optional(),
  categories: z.array(z.string().max(200)).max(50),
  localeCategories: z
    .partialRecord(z.enum(["en", "km"]), z.array(z.string().max(200)).max(50))
    .optional(),
  images: z
    .array(
      z
        .string()
        .max(2000)
        .refine(
          (x) =>
            x.startsWith("/legacy-media/") ||
            x.startsWith("/api/media/file/") ||
            x.startsWith("/media/"),
          "Use a local uploaded image URL",
        ),
    )
    .max(30),
  visible: z.array(z.enum(["en", "km"])).max(2),
  active: z.boolean(),
  homeHidden: z.array(z.enum(["en", "km"])).optional(),
  price: minor,
  posPrice: minor.nullable(),
  choices: z.array(minor).max(100),
  posChoices: z.array(minor).max(100),
  taxBps: z.number().int().min(0).max(10000),
  posTaxBps: z.number().int().min(0).max(10000),
  weightGrams: minor,
  managed: z.boolean(),
  backorder: z.boolean(),
  components: z
    .array(
      z.object({
        productId: z.string().max(100),
        quantity: z.number().int().min(1).max(1000),
      }),
    )
    .max(100),
  barcodes: z.array(z.string().max(100)).max(100),
  version: z.number().int().min(1),
  legacy: z
    .array(z.object({ site: z.string(), id: z.number(), slug: z.string() }))
    .optional(),
  localePolicies: z
    .partialRecord(
      z.enum(["en", "km"]),
      z.object({
        stockStatus,
        virtual: z.boolean().optional(),
        price: minor,
        posPrice: minor.nullable(),
        choices: z.array(minor),
        posChoices: z.array(minor),
        taxBps: z.number().int().min(0).max(10000),
        posTaxBps: z.number().int().min(0).max(10000),
      }),
    )
    .optional(),
});
