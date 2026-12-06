import brand from "@/server/installation.json";
import { buildConfig, APIError, type Access } from "payload";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import sharp from "sharp";
import { allowedShopOrigins, shopOrigins } from "./server/storefront-urls";
import { shopEmailAdapter } from "./server/email-delivery";
import { resetEmailHTML } from "./server/staff-links";
import { guardStaffCredentialUpdate } from "./server/staff-password";
import path from "node:path";
const admin: Access = ({ req }) =>
  req.user?.role === "admin" && !req.user.disabled;
const editor: Access = ({ req }) =>
  ["admin", "manager"].includes(String(req.user?.role)) && !req.user?.disabled;
export default buildConfig({
  secret:
    process.env.PAYLOAD_SECRET ||
    (() => {
      if (process.env.NEXT_PHASE === "phase-production-build")
        return "build-only-not-a-runtime-secret";
      throw Error("PAYLOAD_SECRET is required");
    })(),
  serverURL: shopOrigins().app,
  admin: {
    user: "users",
    meta: { titleSuffix: ` · ${brand.name.en}` },
    importMap: { baseDir: path.resolve(/* turbopackIgnore: true */ ".") },
  },
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URL,
      options: "-c search_path=public",
    },
    push: false,
    migrationDir: path.resolve("src/migrations"),
  }),
  editor: lexicalEditor(),
  sharp,
  email: shopEmailAdapter,
  localization: {
    locales: [
      { label: "English", code: "en" },
      { label: "ខ្មែរ", code: "km" },
    ],
    defaultLocale: brand.operations.contentDefaultLocale,
    fallback: true,
  },
  collections: [
    {
      slug: "users",
      auth: {
        // Staff stay signed in on a device for a week. Each sign-in is a
        // server-side session: Sign out ends it, a password change ends the
        // others, and a disabled account is refused on every request.
        tokenExpiration: 7 * 24 * 3600,
        maxLoginAttempts: 8,
        lockTime: 600000,
        // Resets open the shop workspace's own set-password page.
        forgotPassword: {
          generateEmailSubject: () => `Reset your ${brand.name.en} password`,
          generateEmailHTML: (args) =>
            resetEmailHTML(String(args?.user?.name || ""), args?.token || ""),
        },
        cookies: {
          sameSite: "Lax",
          secure: process.env.APP_ENV === "production",
        },
      },
      hooks: {
        beforeOperation: [
          guardStaffCredentialUpdate,
          async ({ operation, args, req }) => {
            const { checkPassword, guardStaffAuth } =
              await import("./server/staff-guard");
            const data = (args as { data?: Record<string, unknown> }).data;
            if (["create", "update", "resetPassword"].includes(operation))
              checkPassword(data?.password);
            // The shop's own server code uses the local API and is not limited.
            if (
              req.payloadAPI === "REST" &&
              (operation === "login" ||
                operation === "forgotPassword" ||
                operation === "resetPassword")
            )
              await guardStaffAuth(operation, req.headers, data?.email);
            return args;
          },
        ],
        beforeLogin: [
          ({ user }) => {
            if (user.disabled) throw new APIError("Account disabled", 403);
            return user;
          },
        ],
      },
      admin: { useAsTitle: "name" },
      access: {
        admin: ({ req }) => Boolean(req.user && !req.user.disabled),
        unlock: admin,
        create: admin,
        delete: admin,
        read: ({ req }) =>
          req.user?.disabled
            ? false
            : req.user?.role === "admin"
              ? true
              : req.user
                ? { id: { equals: req.user.id } }
                : false,
        update: ({ req }) =>
          req.user?.disabled
            ? false
            : req.user?.role === "admin"
              ? true
              : req.user
                ? { id: { equals: req.user.id } }
                : false,
      },
      fields: [
        { name: "name", type: "text", required: true },
        {
          name: "role",
          type: "select",
          required: true,
          defaultValue: "reader",
          saveToJWT: true,
          options: ["admin", "manager", "cashier", "fulfillment", "reader"],
          access: {
            create: ({ req }) => req.user?.role === "admin",
            update: ({ req }) => req.user?.role === "admin",
          },
        },
        {
          name: "disabled",
          type: "checkbox",
          defaultValue: false,
          access: { update: ({ req }) => req.user?.role === "admin" },
        },
      ],
    },
    {
      slug: "pages",
      admin: { useAsTitle: "title" },
      access: {
        read: ({ req }) =>
          req.user && !req.user.disabled
            ? true
            : { published: { equals: true } },
        create: editor,
        update: editor,
        delete: admin,
      },
      fields: [
        { name: "title", type: "text", localized: true, required: true },
        { name: "slug", type: "text", unique: true, required: true },
        { name: "body", type: "textarea", localized: true },
        { name: "bodyContent", type: "json", localized: true },
        { name: "published", type: "checkbox", defaultValue: false },
      ],
    },
    {
      slug: "media",
      upload: {
        staticDir: path.resolve("media"),
        mimeTypes: [
          "image/jpeg",
          "image/png",
          "image/webp",
          "image/avif",
          "image/gif",
          "application/pdf",
        ],
        imageSizes: [{ name: "card", width: 600, height: 750, fit: "inside" }],
      },
      access: {
        read: () => true,
        create: editor,
        update: editor,
        delete: admin,
      },
      fields: [{ name: "alt", type: "text", localized: true, required: true }],
    },
  ],
  typescript: { outputFile: path.resolve("src/payload-types.ts") },
  cors: allowedShopOrigins(),
  csrf: allowedShopOrigins(),
});
