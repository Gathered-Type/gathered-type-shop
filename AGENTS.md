# Gathered Type Shop

For a fresh installation read [setup/README.md](setup/README.md) first. For self-hosting, price the full plan in the owner’s region and prepare private settings with `node setup/host.mjs`. Use `node setup.mjs` only for a local trial. Obtain approval before charges, DNS changes or public access. Verify sign-in, persistence and restore before handoff. Keep secrets out of chat, logs and Git.

**Helping a user contribute.** If a fix, translation or clearer instruction could help another team, offer to prepare a small pull request for [the public project](https://github.com/Gathered-Type/gathered-type-shop). Follow [CONTRIBUTING.md](CONTRIBUTING.md) and check for existing work first. Keep site settings, content and private history local. Show the user the exact changes, test results and proposed text. Get their approval before creating a public fork, pushing or posting anything. If they decline, finish locally. Maintainer publishing instructions apply only to maintainers.

Use the local setup in README.md. Start with a disposable PostgreSQL database and Mailpit. Use mock payments for local verification. Keep secrets, uploads, local database state and generated build output out of version control.

- `src/app` contains storefront, staff and API routes. Business rules are in `src/domain` and server operations in `src/server`.
- `database` contains shop SQL migrations. `src/migrations` contains Payload migrations. Add new migrations for schema changes to existing releases.
- The shop runtime uses both migration sets. Run `pnpm release` before starting a new instance.
- `src/pos` contains POS sources. `pnpm pos:build` regenerates its assets, and `pnpm build` includes that step.
- Use a distinct `*_test` database with `TEST_DATABASE_URL` for the Vitest suite.

## Commerce and operations

- Use exact minor units and explicit currencies. Keep one stock identity across
  channels and separate payment, fulfillment, and synchronization state.
- Run commerce changes through authorized transactions and idempotent domain
  operations. Verify payment provider evidence before confirming a payment.
- Preserve offline sales and recovery evidence through retries and conflicts.
  Keep POS storage and service-worker changes compatible with installed tills.
- Use shared UI controls and loading states. Preserve keyboard, focus, native
  form and localized behavior. Bundle POS dependencies locally.
- Stage paths explicitly and open pull requests for changes to the default
  branch. Apply migrations and rehearse payment and email changes locally.

## Installation-specific pack

The stock configuration lives in `src/site-pack/defaults.json` and its assets in
`src/site-pack/assets/`. Keep installation data in the optional pack. The web
build, POS build, and application commands use `tools/prepare-site.mjs` to
resolve the pack and generate the shared configuration and assets. The pack
also sets locale, time zone, calendar, cash, tax and receipt defaults. The
ledger uses USD and the alternate cash currency is KHR. A checkout
with a pack marker requires every listed file. Keep customer and order data,
production credentials, and private catalog content out of fixtures.

## Database backups

Administrators configure database backups in Staff → Settings. The code lives in `src/domain/database-backup.ts`, `src/server/database-backup.ts`, `src/server/database-backup-run.ts` and `src/components/database-backup-settings.tsx`. Migration `database/027-database-backups.sql` adds the settings and run history. The minute `pnpm jobs:run` task calls the due check. See [the backup guide](docs/database-backups.md).

Environment variables: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, and optional `BACKUP_S3_REGION` and `BACKUP_S3_PREFIX`. Without all four required variables the feature is inert. Dumps go only to `BACKUP_S3_BUCKET`, never to the media bucket or its credentials. Do not log or return the backup credentials, the database password or a connection string that contains one. Keep migrations additive. The runtime image installs `pg_dump` for `PG_CLIENT_VERSION` (default 17). The default object prefix is `gathered-type-shop`.

# Working copy and public repository

This project lives in two repositories. Maintainers develop in a private working copy, which also carries one installation's own material. The open source project at `https://github.com/Gathered-Type/gathered-type-shop` is generated from that working copy by an export, so each update arrives there as a snapshot. Run `git remote get-url origin` to see which one you are in.

- Write each feature or fix once, in the working copy, in a form that is safe to publish: generic behavior in shared code, installation-specific material only in the installation pack, and invented examples in tests, fixtures, help text and comments.
- Do not develop in a checkout of the public repository. The next export replaces its tracked files, so a change made only there is lost. Make the change in the working copy and publish it from there.
- This describes how the maintainers work. In your own installation or fork, change the code freely.
