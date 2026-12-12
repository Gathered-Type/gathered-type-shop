import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const assetRoots = ["public/brand", "public/book-mockups", "mockups/templates"];
const optionalAsset = "public/pos/icon.svg";

function files(dir, prefix = "") {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(prefix, entry.name);
      if (entry.isDirectory()) return files(join(dir, entry.name), path);
      if (entry.isFile()) return [path];
      throw Error(`Installation pack contains a non-regular file: ${path}`);
    })
    .sort();
}

function removeEmptyDirectories(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = join(dir, entry.name);
    removeEmptyDirectories(child);
    if (!readdirSync(child).length) rmdirSync(child);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function shapeOf(defaults, value, path = "pack") {
  if (Array.isArray(defaults)) {
    if (Array.isArray(value)) return;
  } else if (defaults && typeof defaults === "object") {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, fallback] of Object.entries(defaults)) shapeOf(fallback, value[key], `${path}.${key}`);
      return;
    }
  } else if (typeof defaults === typeof value) {
    return;
  }
  throw Error(`Invalid installation pack field: ${path}`);
}

function writeIfChanged(path, data) {
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  if (existsSync(path) && readFileSync(path).equals(bytes)) return;
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, bytes);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Resolve the checked-in installation once for both web and standalone POS builds. */
export function prepareSite(root = project) {
  const defaults = join(root, "src/site-pack");
  const installation = join(root, "private/brand");
  const marker = join(defaults, "installation-required.json");
  const required = existsSync(marker);
  const installed = existsSync(installation);
  if (required !== installed)
    throw Error(
      required
        ? "This checkout requires the installation pack in private/brand."
        : "Found private/brand without its installation pack marker.",
    );

  const fallback = readJson(join(defaults, "defaults.json"));
  const verified = new Map();
  if (required) {
    const inventory = join(installation, "files.json");
    if (!existsSync(inventory))
      throw Error("The required installation pack is incomplete: missing files.json.");
    const manifest = readFileSync(inventory);
    const hash = createHash("sha256").update(manifest).digest("hex");
    if (readJson(marker).inventorySha256 !== hash)
      throw Error("The required installation pack's file inventory differs from its marker.");
    const wanted = JSON.parse(manifest);
    const actual = files(installation).filter((file) => file !== "files.json");
    if (
      !wanted || typeof wanted !== "object" || Array.isArray(wanted) ||
      JSON.stringify(actual) !== JSON.stringify(Object.keys(wanted).sort())
    )
      throw Error("The required installation pack is incomplete or differs from its file manifest.");
    for (const file of actual) {
      const data = readFileSync(join(installation, file));
      const digest = createHash("sha256").update(data).digest("hex");
      if (!data.length || wanted[file] !== digest)
        throw Error(`Required installation pack file failed SHA-256 verification: ${file}`);
      verified.set(file, data);
    }
  }
  const brand = required ? JSON.parse(verified.get("pack.json")) : fallback;
  shapeOf(fallback, brand);
  if (
    !["en", "km"].includes(brand.site.defaultLocale) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(brand.site.namespace)
  )
    throw Error("The installation pack has an invalid default locale or storage namespace.");

  const { operations } = brand;
  // Keep the historical ledger's units and PayWay contract explicit. Cash
  // defaults and document formats may be configured within that data model.
  if (
    !["en", "km"].includes(operations.contentDefaultLocale) ||
    !(operations.signupCountryCode === "" || /^[1-9][0-9]{0,2}$/.test(operations.signupCountryCode)) ||
    operations.accountingCurrency !== "USD" ||
    operations.alternateCashCurrency !== "KHR" ||
    !["USD", "KHR"].includes(operations.cash.changeCurrency) ||
    !Number.isInteger(operations.cash.rate) ||
    operations.cash.rate < 1000 ||
    operations.cash.rate > 10000 ||
    typeof operations.cash.tillManagementEnabled !== "boolean" ||
    !Number.isInteger(operations.cash.offlineHours) ||
    operations.cash.offlineHours < 1 ||
    !["none", "included", "added"].includes(operations.tax.mode) ||
    !Number.isInteger(operations.tax.rateBps) ||
    operations.tax.rateBps < 0 ||
    operations.tax.rateBps > 10000 ||
    ![0, 1, 2, 3, 4, 5, 6].includes(operations.weekStartsOn)
  )
    throw Error("The installation pack has invalid cash, tax, currency or calendar settings.");
  new Intl.DateTimeFormat(Object.values(operations.receipt.dateLocales), {
    timeZone: operations.timeZone,
    dateStyle: operations.receipt.dateStyle,
    timeStyle: operations.receipt.timeStyle,
  });

  const source = join(required ? installation : defaults, "assets");
  const assetPrefix = "assets/";
  const assets = new Set(required
    ? [...verified.keys()].filter((file) => file.startsWith(assetPrefix)).map((file) => file.slice(assetPrefix.length))
    : files(source));
  for (const path of assets) {
    if (path !== optionalAsset && !assetRoots.some((dir) => path.startsWith(dir + "/")))
      throw Error(`Unexpected installation asset: ${path}`);
  }
  for (const url of [
    brand.logo,
    brand.inverseLogo,
    brand.icon,
    brand.favicon,
    brand.appleIcon,
    ...Object.values(brand.social),
    brand.footer.ownerLogo,
    brand.pos.icon192,
    brand.pos.icon512,
    brand.pos.maskable,
    brand.site.paymentImage,
    brand.site.footerPaymentImage,
    ...Object.values(brand.site.flags),
  ]) {
    if (url && !assets.has("public" + url)) throw Error(`Missing installation asset: ${url}`);
  }
  for (const template of brand.site.mockupTemplates) {
    if (
      !/^[a-z0-9-]+$/.test(template.id) ||
      !assets.has(`mockups/templates/${template.id}/pack.json`) ||
      !assets.has(`public/book-mockups/${template.id}.jpg`)
    )
      throw Error(`Incomplete book mockup template: ${template.id}`);
  }

  for (const path of assets) {
    const data = required ? verified.get(join("assets", path)) : readFileSync(join(source, path));
    if (!data) throw Error(`Installation asset changed during verification: ${path}`);
    writeIfChanged(join(root, path), data);
  }
  for (const dir of assetRoots) {
    for (const file of files(join(root, dir), dir)) {
      // The stock pack's maskable icon is generated by the till builder.
      if (!assets.has(file) && !(file === "public/brand/pos-maskable-512.png" && !required))
        rmSync(join(root, file));
    }
    if (existsSync(join(root, dir))) removeEmptyDirectories(join(root, dir));
  }
  if (!assets.has(optionalAsset)) rmSync(join(root, optionalAsset), { force: true });
  // Browser code sees an explicit projection. The sealed pack, integrations
  // and initial operational settings stay out of the public bundle.
  const { site } = brand;
  const { receipt } = operations;
  const browser = {
    name: brand.name,
    shortName: brand.shortName,
    orderReferencePrefix: brand.orderReferencePrefix,
    logo: brand.logo,
    inverseLogo: brand.inverseLogo,
    icon: brand.icon,
    footer: brand.footer,
    pos: { shortName: brand.pos.shortName },
    site: {
      namespace: site.namespace,
      storefrontHosts: [site.productionOrigins.en, site.productionOrigins.km]
        .filter(Boolean).map((origin) => new URL(origin).hostname),
      paymentImage: site.paymentImage,
      footerPaymentImage: site.footerPaymentImage,
      pickup: site.pickup,
      skuPrefix: site.skuPrefix,
      selectEmptyValue: site.selectEmptyValue,
      seoName: site.seoName,
      thanksName: site.thanksName,
      workspaceLanguages: site.workspaceLanguages,
      documentLanguage: site.documentLanguage,
      categoryAliases: site.categoryAliases,
      primaryCategories: site.primaryCategories,
      copy: {
        headline: { en: site.copy.headline.en, km: site.copy.headline.km },
        intro: { en: site.copy.intro.en, km: site.copy.intro.km },
        footer: site.copy.footer,
        businessCity: site.copy.businessCity,
        businessTime: site.copy.businessTime,
        locationSummary: site.copy.locationSummary,
        offerTimeZone: site.copy.offerTimeZone,
        signupPhone: site.copy.signupPhone,
        checkoutPhone: { en: site.copy.checkoutPhone.en, km: site.copy.checkoutPhone.km },
        sponsorshipPhone: { en: site.copy.sponsorshipPhone.en, km: site.copy.sponsorshipPhone.km },
        downloadPhoneHint: site.copy.downloadPhoneHint,
        examplePhone: site.copy.examplePhone,
        financeDates: site.copy.financeDates,
      },
    },
    operations: {
      timeZone: operations.timeZone,
      weekStartsOn: operations.weekStartsOn,
      includeAnalyticsHistory: operations.includeAnalyticsHistory === true,
      accountingCurrency: operations.accountingCurrency,
      alternateCashCurrency: operations.alternateCashCurrency,
      alternateCashLabel: operations.alternateCashLabel,
      defaultCashRate: operations.cash.rate,
      tax: operations.tax,
      signupCountryCode: operations.signupCountryCode,
      receipt: { dateStyle: receipt.dateStyle, timeStyle: receipt.timeStyle },
    },
  };
  writeIfChanged(join(root, "src/server/installation.json"), JSON.stringify(brand, null, 2) + "\n");
  writeIfChanged(join(root, "src/domain/brand.json"), JSON.stringify(browser, null, 2) + "\n");
  return brand;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) prepareSite();
