/**
 * Référencement › Fiche publique reliée à la fiche Google (v0.304) : lecture en direct de la fiche Google de l'établissement
 * et envoi des modifications (description, téléphone, site, horaires) à Google à l'enregistrement.
 * Droits : lecture `marketing.view`, envoi `marketing.manage` ; établissement vérifié ; organisation de démonstration
 * refusée (aucun appel) ; chaque envoi audité (champs avant / après) ; seuls les champs modifiés partent chez Google.
 */
import { eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { GoogleError, type GoogleFetcher } from "@/lib/google/business";
import {
  buildAttributesPatch,
  buildFichePatch,
  fichePart,
  patchAttributes,
  patchFiche,
  readAttributes,
  readFiche,
  searchCategories,
  type AttributeDef,
  type AttributeValues,
  type CategoryRef,
  type FicheChanges,
  type FicheEdit,
} from "@/lib/google/fiche-edit";
import { writeAudit } from "@/lib/services/core/audit";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  noterApresGoogle,
  orgConnection,
  safeError,
} from "@/lib/services/marketing/google-connection";
import { requireEstablishment } from "@/lib/services/core/scope";

const MASK_KEYS: Record<string, string> = {
  "profile.description": "description",
  phoneNumbers: "phone",
  websiteUri: "website",
  regularHours: "hours",
  title: "title",
  storefrontAddress: "address",
  categories: "categories",
  openInfo: "openInfo",
  specialHours: "specialHours",
  labels: "labels",
};

async function isDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

async function linkedLocation(ctx: AccessContext, establishmentId: string, dbx: DB) {
  if (await isDemo(ctx.organizationId, dbx)) return null;
  const org = await orgConnection(ctx.organizationId, dbx);
  if (!isConnected(org)) return null;
  const conn = await establishmentConnection(ctx.organizationId, establishmentId, dbx);
  const location = locationOf(conn);
  return conn && location ? { conn, location } : null;
}

/** Fiche Google de l'établissement telle que Google l'affiche, ou `linked: false` (pas de fiche reliée) / erreur lisible. */
export async function getGoogleFicheEdit(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now: Date = new Date(),
): Promise<{ linked: false } | { linked: true; fiche: FicheEdit | null; error: string | null }> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l) return { linked: false };
  try {
    const token = await accessToken(ctx.organizationId, dbx, f, now);
    return { linked: true, fiche: await readFiche(token, l.location, f), error: null };
  } catch (e) {
    return { linked: true, fiche: null, error: safeError(e) };
  }
}

/**
 * Envoie à Google les champs modifiés par rapport à la fiche Google actuelle (relue juste avant). Retourne les champs envoyés
 * (vide = rien n'avait changé). Lève GoogleError si Google refuse (rien n'est changé chez Google dans ce cas).
 */
export async function saveGoogleFiche(
  ctx: AccessContext,
  establishmentId: string,
  changes: FicheChanges,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now: Date = new Date(),
  /** Partie telle qu'affichée dans le formulaire : changée entre-temps sur Google, rien n'est écrasé. */
  seen?: { section: string; value: string },
): Promise<{ sent: string[] }> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx))
    throw new GoogleError("Organisation de démonstration : rien n'est envoyé à Google.");
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l) throw new GoogleError("Aucune fiche Google reliée à cet établissement (Réglages › Connexions).");
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const current = await readFiche(token, l.location, f);
  const patch = buildFichePatch(current, changes);
  if (!patch) return { sent: [] };
  if (seen?.value && fichePart(current, seen.section) !== seen.value)
    throw new GoogleError(
      "Cette partie a changé sur Google depuis l'ouverture de la page : rien n'est envoyé. Rechargez la page, puis refaites votre modification.",
    );
  await patchFiche(token, l.location, patch, f);
  // Infos de la fiche gardées pour « Ma fiche » : relues à la prochaine synchronisation (marquées à relire).
  // Seul ce repère est écrit : une lecture des avis faite pendant l'échange avec Google n'est pas écrasée.
  await noterApresGoogle(dbx, async (tx) => {
    await tx
      .update(schema.integrationConnections)
      .set({
        publicConfig: sql`coalesce(${schema.integrationConnections.publicConfig}, '{}'::jsonb) || '{"insightsRefresh": true}'::jsonb`,
      })
      .where(eq(schema.integrationConnections.id, l.conn.id));
    const pick = (o: FicheEdit | FicheChanges, isCurrent: boolean) =>
      Object.fromEntries(
        patch.updateMask.map((m) => {
          const k = MASK_KEYS[m] ?? m;
          const cur = o as FicheEdit;
          // Valeurs « avant » lues sur la fiche Google (formes structurées), « après » telles que demandées.
          const v = isCurrent
            ? k === "address"
              ? cur.addressParts
              : k === "categories"
                ? cur.categoryRefs
                : k === "openInfo"
                  ? { status: cur.openStatus, openingDate: cur.openingDate }
                  : k === "phone"
                    ? { phone: cur.phone, additionalPhones: cur.additionalPhones }
                    : (o as Record<string, unknown>)[k]
            : k === "phone"
              ? {
                  phone: (o as FicheChanges).phone ?? null,
                  additionalPhones: (o as FicheChanges).additionalPhones ?? null,
                }
              : (o as Record<string, unknown>)[k];
          return [k, v ?? null];
        }),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google.fiche_update",
      entityType: "establishment",
      entityId: establishmentId,
      before: pick(current, true),
      after: { ...pick(changes, false), updateMask: patch.updateMask },
    });
  });
  return { sent: patch.updateMask };
}

/** Attributs de la fiche (Wi-Fi, terrasse, paiements, liens…) : liste proposée par Google pour cette fiche + valeurs. */
export async function getGoogleAttributes(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now: Date = new Date(),
): Promise<{ defs: AttributeDef[]; values: AttributeValues } | { error: string } | null> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l) return null;
  try {
    const token = await accessToken(ctx.organizationId, dbx, f, now);
    return await readAttributes(token, l.location, f);
  } catch (e) {
    return { error: safeError(e) };
  }
}

/** Envoie seulement les attributs modifiés (relus juste avant). Retourne les attributs envoyés (vide = rien n'avait changé). */
export async function saveGoogleAttributes(
  ctx: AccessContext,
  establishmentId: string,
  next: AttributeValues,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now: Date = new Date(),
): Promise<{ sent: string[] }> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx))
    throw new GoogleError("Organisation de démonstration : rien n'est envoyé à Google.");
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l) throw new GoogleError("Aucune fiche Google reliée à cet établissement (Réglages › Connexions).");
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const { defs, values } = await readAttributes(token, l.location, f);
  const patch = buildAttributesPatch(defs, values, next);
  if (!patch) return { sent: [] };
  await patchAttributes(token, l.location, patch, f);
  await noterApresGoogle(dbx, (tx) =>
    writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google.fiche_attributes_update",
      entityType: "establishment",
      entityId: establishmentId,
      before: Object.fromEntries(patch.mask.map((m) => [m, values[m] ?? null])),
      after: { ...Object.fromEntries(patch.mask.map((m) => [m, next[m] ?? null])), attributeMask: patch.mask },
    }),
  );
  return { sent: patch.mask };
}

/** Recherche dans la liste officielle des catégories Google (lecture seule). */
export async function searchGoogleCategories(
  ctx: AccessContext,
  establishmentId: string,
  query: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now: Date = new Date(),
): Promise<CategoryRef[]> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l) throw new GoogleError("Aucune fiche Google reliée à cet établissement.");
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  return searchCategories(token, query, f);
}
