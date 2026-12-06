# Storefront, Staff and POS languages

## Storefront

English and Khmer have their own commerce channels, which control edition visibility and shop policies. Additional storefront languages map to one of those channels and use the same stock. To try the included Spanish pack, set `SHOP_STOREFRONT_LOCALES=es` in `.env` and visit `/es`. Optionally set `SHOP_STOREFRONT_DEFAULT=es` to open Spanish at the main origin.

1. Copy [es.ts](../src/storefront-locales/es.ts) and [es-commerce.ts](../src/storefront-locales/es-commerce.ts). Choose a canonical BCP 47 tag, such as `fr`, `pt-BR` or `ar`. Set the label in the language itself, `direction` to `ltr` or `rtl`, and `channel` to `en` or `km`.
2. Translate the interface messages and commerce values. Keep English lookup keys and placeholders such as `{reference}` intact. Provide reviewed policy and information pages in the pack's `pages` map.
3. Add the pack to the registry in [storefront-localization.ts](../src/server/storefront-localization.ts) and enable its tag with `SHOP_STOREFRONT_LOCALES`. Use commas for multiple tags. The root defaults to English unless a default language or dedicated host is configured. Keep published packs enabled while customer links are in use.
4. Run `pnpm typecheck` and `pnpm exec vitest run tests/app/storefront-localization.test.ts`. Build and preview on the isolated local shop. Test search, checkout with mock payments, order returns, saved customer links and keyboard navigation at phone and desktop widths. For RTL packs, check mixed-direction titles, monetary values and order references, and whether the bundled fonts cover the script.

### Publish and translate a book

In **Staff → Catalog → New book**, choose the printed edition's language in **Language & shops**. In **Titles & details**, enter the title that appears on the book. With Spanish enabled, a Spanish edition can use its original title even if its English and Khmer listing titles are empty. The selected commerce channel controls which shops list the edition. The title on existing URLs can be edited without changing the saved slug.

Use **[Language] storefront listing** in the details step to supply a translated title and description for an extra storefront language. Each blank field falls back to the optional translation keyed by SKU under the pack's `books`, then to the mapped channel and the other source language. The original edition title remains available as a display fallback and fallback text carries its source language. Stock, prices, product URLs and fulfillment stay on the same record.

Set `localizedDocuments: true` only after reviewing transactional email and receipt strings. PDF output uses the channel language if the bundled font lacks the required glyphs or the locale requires RTL layout. The saved order still controls titles and financial facts. Provider-hosted payment screens and some specialized workflows use their own languages.

## Staff workspace

Choose **Staff language** on sign-in or in the sidebar. English is the fallback. To add a locale, copy [the Spanish catalog](../src/staff-languages/es.ts), register its tag, label and writing direction in [the staff language registry](../src/staff-languages/index.ts), and translate values with the English keys and placeholders preserved. This selector covers sign-in, navigation and selected operational screens. Untranslated strings appear in English. Run `pnpm exec vitest run tests/app/staff-languages.test.ts` and verify language persistence across sign-in and reload.

## Counter POS

Choose **Interface language** in first-run setup or the **Setup** section of a prepared till. Copy [the Spanish POS dictionary](../src/pos/languages/es.json) and register the new dictionary in [the POS language registry](../src/pos/language.tsx). Set the locale label, direction and preferred catalog channel. Both channel titles remain searchable. Preserve the English keys and placeholders. Missing messages fall back to English.

Run `pnpm pos:build` and `pnpm exec vitest run tests/app/pos-pwa.test.ts`. Confirm the language selector works with an active cart, persists after reload, and remains available on a prepared device when offline. Check mobile widths and the bundled font coverage.
