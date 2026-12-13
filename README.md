# Gathered Type Shop

A self-hosted bookshop with a public catalog, checkout, staff workspace and browser-based point of sale. Includes print and digital editions, inventory, order fulfillment, receipts, and cash sales. A fresh installation starts with an empty catalog.

## Launch Shop with your AI agent

Start with an empty catalog. You can add a book and try checkout without charging a customer. You’ll need a domain and an email provider. [Choose Stripe Checkout, PayPal or ABA PayWay](docs/hosted-payments.md) for online payments. Each merchant uses their own account.

You own the hosting account and pay the provider directly. Copy this prompt into an AI coding agent that can run commands.

```text
Help me launch Shop from https://github.com/Gathered-Type/gathered-type-shop
Read AGENTS.md and setup/README.md. Ask about my domain, budget and region.
Compare my existing hosting, if any, with a low-cost server. Estimate the
monthly bill including backups and email. Use Coolify or Docker in my account.
Ask before spending money, changing DNS or making the site public.
Keep secrets out of chat. Keep checkout private until I have approved payments
and mail. Show me how to add a book.
Check sign-in, storage and backups. Show me how to restart and update it.
If we fix a setup problem others may face, offer to draft a pull request. Keep
our details private and ask before sharing anything.
```

**Prefer to do it yourself?** [Set up Coolify](setup/README.md#recommended-for-a-dashboard), [use Docker with automatic HTTPS](setup/README.md#alternative-for-one-vps-without-a-dashboard) or [try it locally](setup/README.md#optional-local-trial) before renting a server.

<details>
<summary>Instructions for AI agents</summary>

Read [AGENTS.md](AGENTS.md) and the [setup guide](setup/README.md) first. Preserve existing installations. For a new server, prepare private settings with `node setup/host.mjs YOUR_HOSTNAME --json`. After the owner fills in missing values, add `--check` to validate them. For a local trial only, use `node setup.mjs check --json`, then `node setup.mjs start --json`. Verify a running trial with `node setup.mjs verify --json`. Keep credentials in private settings.

</details>

**Help other teams.** Did you make setup easier or fix a bug? Your agent can [prepare a pull request](CONTRIBUTING.md) for you to review. For example, you could share a fix for a receipt that rounds a price incorrectly while keeping the catalog, customer details and orders private.

The [language guide](docs/languages.md) covers storefront, Staff and POS translations, edition titles and fallbacks.

## Local setup

Install Node.js 24.22.3 or newer, pnpm 10.34.9, and Docker with Compose. Docker provides local PostgreSQL and Mailpit.

```sh
cp .env.example .env
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm release
pnpm seed
pnpm build
pnpm start
```

Before running `pnpm seed`, set `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD` in `.env`. The password must have at least 14 characters. For a local-only session, the example database and mail settings already match Compose. Generate random values for `PAYLOAD_SECRET` and `JOB_TOKEN` with `openssl rand -hex 32`.

- Open [the storefront](http://localhost:3210). The root opens the English catalog. The checkout uses mock payments and email goes to [Mailpit](http://localhost:18025).
- Sign in at [Staff](http://localhost:3210/staff), add a book under **Catalog**, enable its English listing, and add stock for print products. Configure the shop address, opening hours, receipt identity, payment methods and other options under **Settings**. Publish policy pages using the corresponding footer slugs.
- Open [POS](http://localhost:3210/pos/index.html) once signed in. Run `pnpm jobs:run` with the server running to process due tasks such as email and reservation expiry.
- For development, run `pnpm pos:build` before `pnpm dev` if testing POS. For an existing install, run `pnpm release` again after schema changes.

## Configuration and hosting

Set the application environment in your host before running migrations or starting the server. Use a dedicated PostgreSQL database, persistent storage for `media/`, and an HTTPS origin in `APP_URL` with `APP_ENV=production`. Schedule `pnpm jobs:run` against the running instance. [Database backups](docs/database-backups.md) copy that database to a separate private bucket. They stay off until the backup variables are set. The included Dockerfile builds the standalone server and optional book mockup renderer. The container runs migrations at start and has a separate bootstrap command, `pnpm seed`. Monitor `/shop-api/health/live` and `/shop-api/health/ready`.

The storefront supports English and Khmer on a single origin. Set both `SHOP_EN_URL` and `SHOP_KM_URL` for separate hosts. Set `SHOP_STOREFRONT_LOCALES=es` to enable the Spanish storefront, and `SHOP_STOREFRONT_DEFAULT=es` to open it on the application origin. Use settings for staff and POS language preferences. The commerce model uses USD, with optional KHR cash handling and optional Stripe, PayPal and ABA PayWay checkout.

Under **Staff → Settings → Storefront**, enable **Donation mode** to use donation
wording on the storefront, at the POS, and in customer emails and receipts.
Book amounts and payment methods follow the usual shop settings. To apply the
wording to a prepared till, open **Setup → Refresh this POS** while online.
Completed transactions keep their original wording. Choose **No tax** under
**Staff → Settings → Tax** if the shop should charge no tax.

To change the storefront name, icons, and POS name, edit `src/site-pack/defaults.json` and replace the corresponding files in `src/site-pack/assets/`. Rebuild the app to update POS release assets. Shop contact and receipt details are editable from Staff. See [.env.example](.env.example) for optional integrations. Finance report delivery, Ghost synchronization, and Google Analytics need explicit configuration.

### Newsletter signup and free downloads

Purchases, customer profiles and contest entries never subscribe anyone. Checkout offers an unchecked book-news option. Readers confirm by email. Optional Ghost sync respects existing opt-outs and leaves earlier unconfirmed memberships for review.

**Staff → Settings → Storefront → Free downloads** requires a subscription by default. Readers enter a name and email, agree to book news and receive one **Subscribe and download** link. Opening it within 48 hours confirms their subscription and opens the selected file. Samples stay open. Turn the setting off for direct downloads.

Before publishing subscriber downloads, configure **Email delivery**, run the background jobs and test a link in a private browser. Keep the storefront URL correct for each language. Shop hides gated links in the catalog, but anyone with a direct media URL can still share it.

## Upgrading an existing installation

> **Check your tax setting before upgrading.** The previous fallback was 10%
> included in prices. The new stock fallback is zero. If your database has no
> saved tax setting, set `operations.tax` to
> `{"mode":"included","rateBps":1000}` in `src/site-pack/defaults.json` before
> rebuilding, or save **Prices include tax → 10%** in Staff settings.

Use the same database and preserve `media/`, `public/legacy-media/`, your
environment variables, and the backup bucket settings. Run `pnpm release`
after rebuilding. The migrator recognizes the earlier public checksums for
migrations 004 and 021 and keeps their records and data.

Before retiring the old checkout, copy any defaults your shop relies on into
the following properties in `src/site-pack/defaults.json`. Your saved cash and
tax settings continue to take precedence.

| Setting | How to retain the previous behavior |
| --- | --- |
| Business location | Set `site.copy.businessCity` to the previous label. Set `operations.timeZone` to the time zone in the old checkout’s `src/domain/analytics.ts`. Reports use midnight in that zone as the day boundary. The stock zone is now UTC. |
| Calendar week | Keep `operations.weekStartsOn` at `0` for Sunday. |
| Phone input and matching | Keep the previous calling code in `operations.signupCountryCode`. Use numbers beginning with `+` when changing the format or calling code. See the rules below. |
| Cash and the till | Keep the saved cash rate or use the rate in the old checkout’s migration 004 for `operations.cash.rate`. The previous currency settings were USD for accounting, KHR as the alternate tender and USD for change. Keep `operations.cash.offlineHours` at `48` and `operations.cash.tillManagementEnabled` at `false` to retain the previous defaults. A fresh database uses all four values from `operations.cash`. |
| Existing category links | Copy the earlier alias rows and featured keys from `src/domain/discovery.ts` in the old checkout to `site.categoryAliases` and `site.primaryCategories`. Preserve the same keys to keep existing collection URLs. |

### Phone input formats

Leave `operations.signupCountryCode` empty to require international numbers
beginning with `+` for download signup and sponsorship. Setting a calling
code permits the legacy domestic format with a leading `0` and an eight- or
nine-digit number after it. Signup also accepts the configured calling code
written without `+`. Other domestic formats need the full international
number. For example, enter `+1 202 555 0100` for a number in calling code
`1`. The bare `202 555 0100` is rejected by signup and sponsorship
validation and produces a different customer lookup key. Keep or convert older
contact records consistently before changing the configured calling code.

## Studio Paperback mockups

Install Rust using the version in `mockups/renderer/rust-toolchain.toml` and run `pnpm mockups:build` to enable store photos in the book editor. The Dockerfile includes the renderer. The Studio Paperback pack and thumbnail are checked in under `src/site-pack/assets/`. Regenerate them with `node tools/generate-studio-paperback.mjs`.

## Checks

Run `pnpm test:build` and `pnpm typecheck`. Create a distinct database ending in `_test`, for example `docker compose exec -T postgres createdb -U shop shop_test`, then run:

```sh
TEST_DATABASE_URL=postgres://shop:local-shop-only@127.0.0.1:55432/shop_test pnpm test
```

The database tests recreate tables in that database. `pnpm mockups:test` runs the Rust renderer tests.

### Browser checks

Use an isolated Mailpit and a fresh local PostgreSQL database ending in
`_test`, separate from the Vitest database. Set `APP_ENV=local`,
`PAYMENT_PROVIDER=mock` and `DATABASE_URL` in `.env`. Use the literal host
`127.0.0.1` in the database URL and an explicit port in the app URL, for
example `APP_URL=http://127.0.0.1:3210`. Set `PLAYWRIGHT_BASE_URL` to the
same origin if it is set, and `PLAYWRIGHT_MAILPIT_URL` to the Mailpit web
origin if it runs on a different port.

After starting PostgreSQL and Mailpit, run these commands at the checkout root:

```sh
pnpm release
pnpm seed
pnpm mockups:build
pnpm build
pnpm exec playwright install chromium webkit
pnpm test:e2e:local
```

The launcher starts its own built shop, verifies its database and seeds the
empty catalog with invented books, covers, a download and policy pages. It runs
Playwright against that process and stops it afterward. Leave the app port free.
The tests create orders and change settings. Recreate the browser test database
and run `pnpm release` and `pnpm seed` before each fresh run. To pass a
Playwright filter or reporter, append it to `pnpm test:e2e:local`.
Run `pnpm test:e2e:guard` after building to check that the launcher refuses
to seed an existing listener.

## License

The application and original Studio Paperback generator, assets and documentation use the [MIT License](LICENSE). See [asset notices](NOTICE.md) for the logo font, bundled fonts and UI source acknowledgments.
