import type { PoolClient } from "pg";
import type { Actor } from "@/domain/types";
import { resellerIdSchema, type ResellerAlias } from "@/domain/resellers";
import {
  deactivateResellerImportProfileSchema,
  importHeaderFingerprint,
  normalizeImportAlias,
  profileFits,
  proposeResellerImportProfile,
  proposeResellerImportProfileSchema,
  saveResellerImportProfileSchema,
  type ResellerImportProfile,
  type ResellerImportProfiles,
} from "@/domain/reseller-import";
import { audit } from "./commerce";
import { requireRole, ShopError } from "./auth";
import {
  conflict,
  loadReseller,
  notFound,
  resellerManagerRoles,
  resellerWrite,
  snapshot,
} from "./reseller-store";

const profileColumns = `id,reseller_id AS "resellerId",version,name,
  header_fingerprint AS "headerFingerprint",header_labels AS headers,column_roles AS columns,
  skip_rules AS skip,number_format AS "numberFormat",source_kind AS "sourceKind",
  aliases,row_order AS "rowOrder",active,created_at AS "createdAt",updated_at AS "updatedAt",actor`;
type ProfileRow = Omit<ResellerImportProfile, "createdAt" | "updatedAt"> & {
  createdAt: Date;
  updatedAt: Date;
};
const profileView = (row: ProfileRow): ResellerImportProfile => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export async function loadResellerImportProfiles(
  db: PoolClient,
  resellerId: string,
) {
  const { rows } = await db.query<ProfileRow>(
    `SELECT * FROM (
       SELECT DISTINCT ON (id) ${profileColumns}
       FROM shop.reseller_import_profiles WHERE reseller_id=$1 ORDER BY id,version DESC
     ) AS profiles ORDER BY active DESC,"updatedAt" DESC,id`,
    [resellerId],
  );
  return rows.map(profileView);
}

export async function listResellerImportProfiles(
  a: Actor,
  input: unknown,
): Promise<ResellerImportProfiles> {
  requireRole(a, resellerManagerRoles);
  const resellerId = resellerIdSchema.parse(input);
  return snapshot(async (db) => {
    await loadReseller(db, resellerId);
    return { profiles: await loadResellerImportProfiles(db, resellerId) };
  });
}

export async function proposeImportProfile(a: Actor, input: unknown) {
  requireRole(a, resellerManagerRoles);
  return proposeResellerImportProfile(
    proposeResellerImportProfileSchema.parse(input),
  );
}

type Revision = Omit<ResellerImportProfile, "updatedAt" | "createdAt"> & {
  createdAt?: string;
};
async function insertRevision(db: PoolClient, profile: Revision) {
  const {
    rows: [row],
  } = await db.query<ProfileRow>(
    `INSERT INTO shop.reseller_import_profiles
       (id,reseller_id,version,name,header_fingerprint,header_labels,column_roles,skip_rules,
        number_format,source_kind,aliases,row_order,active,created_at,actor)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,coalesce($14::timestamptz,clock_timestamp()),$15)
     RETURNING ${profileColumns}`,
    [
      profile.id,
      profile.resellerId,
      profile.version,
      profile.name,
      profile.headerFingerprint,
      JSON.stringify(profile.headers),
      JSON.stringify(profile.columns),
      JSON.stringify(profile.skip),
      profile.numberFormat,
      profile.sourceKind,
      JSON.stringify(profile.aliases),
      JSON.stringify(profile.rowOrder),
      profile.active,
      profile.createdAt ?? null,
      profile.actor,
    ],
  );
  return { target: profile.id, result: profileView(row) };
}

export async function saveResellerImportProfile(a: Actor, input: unknown) {
  requireRole(a, resellerManagerRoles);
  const d = saveResellerImportProfileSchema.parse(input);
  return resellerWrite(
    a,
    "reseller-import-profile-save",
    d.resellerId,
    d,
    async (db) => {
      await loadReseller(db, d.resellerId);
      const id = d.profileId ?? d.key;
      const profiles = await loadResellerImportProfiles(db, d.resellerId);
      const previous = profiles.find((profile) => profile.id === id);
      if (d.profileId && !previous) notFound("Import profile");
      if (
        previous &&
        (previous.version !== d.version || previous.version === 2_147_483_647)
      )
        conflict("The import profile changed. Reload it before saving");
      const headerFingerprint = importHeaderFingerprint(d.profile.headers);
      if (
        profiles.some(
          (p) =>
            p.id !== id &&
            p.active &&
            p.sourceKind === d.profile.sourceKind &&
            profileFits(p, d.profile.headers),
        )
      )
        conflict(
          "An active import profile already uses these headers for this source",
        );
      const aliases = new Set<string>();
      for (const alias of d.profile.aliases) {
        const normalized = normalizeImportAlias(alias.kind, alias.value);
        const key = `${alias.kind}:${normalized}`;
        if (
          !normalized ||
          normalized.length > (alias.kind === "code" ? 120 : 1000) ||
          aliases.has(key)
        )
          throw new ShopError(
            "Use distinct, valid codes or descriptions for each profile alias",
          );
        aliases.add(key);
      }
      const rowOrder = [...new Set(d.profile.rowOrder)];
      const products = [
        ...new Set([
          ...rowOrder,
          ...d.profile.aliases.map((alias) => alias.productId),
        ]),
      ];
      const { rowCount } = await db.query(
        "SELECT id FROM shop.products WHERE id=ANY($1::text[])",
        [products],
      );
      if (rowCount !== products.length) notFound("Book");
      return insertRevision(db, {
        ...d.profile,
        rowOrder,
        id,
        resellerId: d.resellerId,
        version: (previous?.version ?? 0) + 1,
        headerFingerprint,
        active: true,
        createdAt: previous?.createdAt,
        actor: a.id,
      });
    },
  );
}

export async function deactivateResellerImportProfile(
  a: Actor,
  input: unknown,
) {
  requireRole(a, resellerManagerRoles);
  const d = deactivateResellerImportProfileSchema.parse(input);
  return resellerWrite(
    a,
    "reseller-import-profile-deactivate",
    d.resellerId,
    d,
    async (db) => {
      await loadReseller(db, d.resellerId);
      const profile =
        (await loadResellerImportProfiles(db, d.resellerId)).find(
          (p) => p.id === d.profileId,
        ) ?? notFound("Import profile");
      if (
        !profile.active ||
        profile.version !== d.version ||
        profile.version === 2_147_483_647
      )
        conflict("The import profile changed. Reload it before deactivating");
      return insertRevision(db, {
        ...profile,
        active: false,
        version: profile.version + 1,
        actor: a.id,
      });
    },
  );
}

export async function correctResellerProfileAliases(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  reportId: string,
  corrections: ResellerAlias[],
) {
  if (!corrections.length) return;
  const byKey = new Map(
    corrections.map(({ kind, code, productId }) => [
      `${kind ?? "code"}:${code}`,
      productId,
    ]),
  );
  for (const profile of await loadResellerImportProfiles(db, resellerId)) {
    if (!profile.active) continue;
    const replacements: {
      kind: string;
      value: string;
      from: string;
      to: string;
    }[] = [];
    const aliases = profile.aliases.map((alias) => {
      const productId = byKey.get(
        `${alias.kind}:${normalizeImportAlias(alias.kind, alias.value)}`,
      );
      if (!productId || alias.productId === productId) return alias;
      replacements.push({
        kind: alias.kind,
        value: alias.value,
        from: alias.productId,
        to: productId,
      });
      return { ...alias, productId };
    });
    if (!replacements.length) continue;
    if (profile.version === 2_147_483_647)
      conflict("The import profile has reached its version limit");
    const { result } = await insertRevision(db, {
      ...profile,
      aliases,
      version: profile.version + 1,
      actor: a.id,
    });
    await audit(db, a, "reseller-import-profile-corrected", profile.id, {
      resellerId,
      reportId,
      previousVersion: profile.version,
      version: result.version,
      replacements,
    });
  }
}
