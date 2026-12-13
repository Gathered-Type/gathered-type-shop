# Set up Shop

The owner rents the server and controls the domain, billing and recovery email. Start with one app. You can also [try it locally](#optional-local-trial) before paying for hosting.

## Choose a home

1. Ask about an existing server, location, monthly limit, domain and preferred language. Reuse suitable capacity with permission. Check disk, backups and memory before adding anything to a shared machine. For an existing installation, preserve settings and data and use the upgrade guide.
2. For a new server, compare a nearby [Hetzner](https://www.hetzner.com/cloud/) plan with [DigitalOcean](https://www.digitalocean.com/pricing/droplets). For a price reference, [Hetzner lists](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) €5.49/month for CX23 and €8.49 for CX33 in Germany and Finland before VAT and IPv4. Check availability and current regional prices. Budget for 2 CPU cores and 4 GB memory for a small prebuilt app, around 8 GB or more for source builds. These are planning estimates. Build one service at a time on small hosts.
3. Quote the full recurring bill including tax, IP, domain renewal, backup storage, mail, uploads and traffic. List optional services separately. Ask the owner to approve the plan and pay providers directly. Keep recovery codes with the owner.

Supply the staff email and authenticated SMTP settings with a verified sender. For online payments connect [Stripe, PayPal or ABA PayWay](../docs/hosted-payments.md). Confirm eligibility and fees before renting a server if payments are essential. Leave unconfigured gateways disabled.

## Prepare settings

Use a fresh public checkout on a trusted computer with Node.js 24. Replace the example with the actual hostname.

```sh
node setup/host.mjs press.example.org
```

This offline command writes a new private file at `~/.config/gathered-type/gathered-type-shop/press.example.org/production.env`. It generates independent secrets, lists the empty fields to fill, and refuses to overwrite a file. Add `--json` for automation. Have the owner fill missing values privately. Use the hosting service's secret fields for credentials. Keep settings in a password manager. Never paste, log or commit the file. Keep local trial settings separate.

Run `node setup/host.mjs press.example.org --check` before first deployment. It checks file permissions, required fields and URLs without contacting providers or revealing values. Reuse the same file if interrupted.

## Recommended for a dashboard

1. Use an existing Coolify instance or follow [Coolify installation](https://coolify.io/docs/get-started/installation) on a fresh VPS. [Self-hosted Coolify](https://coolify.io/pricing/) has no license fee. Secure the owner account immediately. Restrict dashboard and SSH access. Use a trusted gateway or provider access controls to keep first setup private.
2. In a project add a **Public Repository** application from [this repository](https://github.com/Gathered-Type/gathered-type-shop). Select the [Docker Compose build pack](https://coolify.io/docs/applications/build-packs/docker-compose), base directory `/` and file [/compose.coolify.yaml](../compose.coolify.yaml). Review the revision, disable unattended updates and leave automatic preview domains off.
3. In Environment Variables import the prepared values privately. Keep secrets runtime-only. Allow only the public build arguments listed in the Compose file at build time. Review quoting for provider values containing dollar signs or spaces.
4. With permission point each hostname's A record to the server. Set AAAA only for working IPv6. Route the [HTTPS domain](https://coolify.io/docs/knowledge-base/domains) to `app` on port **3210**. Use the port in the proxy target only. Check DNS and TLS, keep database ports private and remove any unprotected temporary domains. If private access is unavailable, use the standalone option below for first setup.
5. Deploy. Wait for the application checks below and finish the owner account before opening access. Keep persistent volumes attached across deployments.

## Alternative for one VPS without a dashboard

Use a clean Linux server with [Docker Engine and Compose](https://docs.docker.com/engine/install/), DNS pointed to it, and TCP 80 and 443 free. [Caddy](https://caddyserver.com/docs/automatic-https) manages certificates. Use direct DNS without another proxy. Transfer the private settings securely outside the checkout with mode 600. Add `SETUP_CLIENT_IP` to that file with the owner's actual public IP. This initially limits web access to that address. On the server, from the same revision, use a unique, stable project name.

```sh
settings="$HOME/.config/gathered-type/gathered-type-shop/press.example.org/production.env"
stack() {
  docker compose -p press-shop --env-file "$settings" -f compose.coolify.yaml -f setup/https.yaml "$@"
}
stack config --quiet
stack up -d --build
stack ps
```

Use a clean shell without conflicting environment exports. To run a command inside a service, use `stack exec SERVICE COMMAND`. For Coolify, use the equivalent service terminal. Stop on validation errors. Run `stack logs --tail 50` privately for failures. Use `stack stop` and `stack start` to pause and resume. Run `stack up -d` after changing settings. Once the owner approves public access, set `SETUP_CLIENT_IP="0.0.0.0/0 ::/0"` and run `stack up -d https`. Keep private sites restricted. To add another app to this VPS, use a single shared reverse proxy or Coolify. Only one proxy can own these ports.

## First sign-in and checks

1. Check `/shop-api/health/live` and `/shop-api/health/ready` for HTTP 200. Startup applies migrations. In the `app` terminal run `pnpm seed` once, then sign into `/staff`. The owner reads the bootstrap password privately, changes it, removes both `BOOTSTRAP_*` settings and redeploys.
2. Add a book and cover. Confirm they survive restart. Set up `pnpm jobs:run` every minute inside `app` and verify delivery to the owner only.
3. Test the order flow locally with mock payments. Production has no mock fallback. For ABA only, after explicit approval add `PAYWAY_MERCHANT_ID` and `PAYWAY_API_KEY`, configure merchant callbacks and verify reconciliation with the merchant. Never place a live order as a health check.

## Keep it running

Before launch, schedule encrypted daily off-server backups of PostgreSQL database `shop`, `uploads` and `covers`. Use a consistent database dump and matching file snapshot. Protect the settings separately. Restore into an isolated project with outbound jobs disabled and verify sign-in and sample data. A server disk alone is insufficient.

Record the URL, owner, monthly estimate, revision, volume names, last restore test and renewal dates. Monitor disk space, billing and failed jobs. Before an update, back up, read release notes and test the new revision on a restored copy. Redeploy with the same project and volumes. To roll back incompatible migrations restore the previous database, files, settings and revision together. Never discard volumes to fix a failed start.

## Optional local trial

Use a fresh public clone with Node.js 24.22.3, Docker Compose v2 and pnpm 10.34.9.

```sh
node setup.mjs check
node setup.mjs start --email=owner@example.org --locale=en
```

Choose en, km or es. The owner signs into Staff with BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD from .env and changes the password. Payments are simulated. Mail stays in Mailpit.

Leave the launcher running. In another terminal use `node setup.mjs verify` and `node setup.mjs stop`. Restart with `node setup.mjs start` without flags. Use `init` to prepare settings only. Add `--json` to any command for machine-readable events. A nonzero exit needs attention. Keep logs under `.gt-local/` private. If settings or data already exist, preserve them and use the [manual guide](../README.md#local-setup). Never reset unrelated services.

After signing in and securing the account, stop the trial and run `node setup.mjs finish` to remove first-use settings. This does not change the password in the database.

## Help the next person

If you fixed a setup problem or found a missing step, ask your agent to [prepare a pull request](../CONTRIBUTING.md). Review the proposed change together. Keep your settings and private data local, and share only what you approve.
