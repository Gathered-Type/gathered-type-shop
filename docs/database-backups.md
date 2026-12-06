# Database backups

An administrator can copy the shop's PostgreSQL database to a private S3-compatible bucket. Cloudflare R2 is one service that works. The shop runs `pg_dump` itself. The default schedule is monthly. Restore is a manual procedure; the workspace does not download or restore a backup.

The dump contains customers and orders. It goes only to the bucket named by `BACKUP_S3_BUCKET`. It never uses the media or uploads bucket. Staff, cashiers and the storefront cannot see backup status, object keys, sizes or errors, and they cannot start a backup.

## Environment

Set these on the application. Leave them unset in local development: the shop still builds, starts and passes tests, scheduled backups do nothing, and **Back up now** stays off.

| Variable | Required | Purpose |
| --- | --- | --- |
| `BACKUP_S3_ENDPOINT` | yes | S3 API endpoint, for example `https://<account>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | yes | Private bucket used only for backups |
| `BACKUP_S3_ACCESS_KEY_ID` | yes | Access key ID for that bucket |
| `BACKUP_S3_SECRET_ACCESS_KEY` | yes | Secret key for that bucket |
| `BACKUP_S3_REGION` | no | Defaults to `auto` |
| `BACKUP_S3_PREFIX` | no | Folder inside the bucket. Defaults to `gathered-type-shop` |

Give each installation its own bucket, or its own `BACKUP_S3_PREFIX`. Retention deletes older backups by name under that prefix, so two installations that share a prefix can delete each other's backups.

Create a bucket that is private and separate from book covers and other media. Create a token that can list, read, write and delete objects only in that bucket. A token that can also read the media bucket is broader than this feature needs.

R2 bucket lock rules (or the equivalent object lock on another S3 service) can stop a compromised app from deleting its own backups. The shop's retention cleanup deletes older objects under its own backup names. If the lock rejects those deletes, the backup still counts as successful and the admin page shows a cleanup warning. The locked objects stay in the bucket.

Add a lifecycle rule that aborts incomplete multipart uploads after one or two days. A deploy or a crash in the middle of a backup leaves uploaded parts behind, and those parts keep using storage until they are aborted.

The runtime image installs the PostgreSQL client from PGDG. The Docker build argument `PG_CLIENT_VERSION` defaults to `17`, matching the PostgreSQL 17 service in Compose. `pg_dump` must be that major version or newer. A backup refuses to start when the client is missing or older, and the admin page shows that message.

## Admin setting

Sign in as an administrator and open **Staff → Settings → Database backups**. Other roles do not see the section.

- **Schedule:** Off, Daily, Weekly or Monthly. Monthly is the default.
- **Backups to keep:** from 1 to 365. The default is 12. After a successful backup, older files that match this shop's backup names are deleted. Nothing else in the bucket is deleted.
- The page shows whether storage is configured, the last success (time and size), the last failure, when the next backup is due, and the last 10 runs.
- **Back up now** runs immediately and shows the result. It still runs when the schedule is Off. It does not run while storage is unconfigured or while another backup is running.

The existing minute task, `pnpm jobs:run`, checks whether a backup is due. The check is cheap. A daily backup is due 1 day after the last success, a weekly backup after 7 days, and a monthly backup after one calendar month. The first backup is due as soon as storage is configured and the schedule is not Off. After a failed scheduled attempt, the next scheduled attempt waits at least 6 hours. **Back up now** does not wait.

Only one backup runs at a time. A second attempt reports that a backup is already running. A run that stays "running" for longer than 60 minutes is marked failed so a later attempt can start. The dump is streamed to the bucket and is not written to a temporary file.

Object keys look like `gathered-type-shop/shop-20370405T030000Z.dump`. The timestamp is UTC.

## Restore

Practice this on a disposable database before you need it. Restoring replaces the data in the database you name.

1. Sign in as an administrator and copy the object key from **Settings → Database backups**, or list the keys in the private bucket. Pick the dump you want, usually the newest successful one.
2. On a trusted machine, download that one object from the backup bucket. Do not commit the file, email it, or put it in the media bucket. With the AWS CLI pointed at the same endpoint:

   ```sh
   AWS_ACCESS_KEY_ID="the-backup-access-key" \
   AWS_SECRET_ACCESS_KEY="the-backup-secret" \
   aws s3 cp "s3://your-backup-bucket/gathered-type-shop/shop-20370405T030000Z.dump" ./shop.dump \
     --endpoint-url "https://<account>.r2.cloudflarestorage.com"
   ```

3. Restore into a new empty database first. `pg_restore` should be the same major version as the dump, or newer. Pass the password through the environment, not on the command line:

   ```sh
   export PGHOST="the-database-host"
   export PGPORT="5432"
   export PGUSER="the-database-user"
   export PGPASSWORD="the-database-password"
   export PGDATABASE="shop_restore"
   createdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" "$PGDATABASE"
   pg_restore --format=custom --no-owner --no-privileges --dbname "$PGDATABASE" ./shop.dump
   ```

4. Point a disposable copy of the shop at `shop_restore` and check that staff can sign in, a recent order is present, and stock looks right. When you intend to replace the live database, stop shop traffic, restore into the maintenance database, then switch `DATABASE_URL` only after that check. `--clean --if-exists` drops existing objects before recreating them. Use it only when you mean to replace that database, and only after you have another copy.

5. Delete the downloaded dump from the trusted machine when you are finished. Leave the copy in the private bucket until retention removes it.

The application migrations and Payload migrations are inside the dump. You do not apply them again onto a database you just restored.
