/**
 * Référencement › Fiche publique reliée à la fiche Google (v0.304) : lecture en direct de la fiche Google de l'établissement
 * et envoi des modifications (description, téléphone, site, horaires) à Google à l'enregistrement.
 * Droits : lecture `marketing.view`, envoi `marketing.manage` ; établissement vérifié ; organisation de démonstration
 * refusée (aucun appel) ; chaque envoi audité (champs avant / après) ; seuls les champs modifiés partent chez Google.
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { GoogleError, type GoogleFetcher } from "@/lib/google/business";
import { buildFichePatch, patchFiche, readFiche, type FicheChanges, type FicheEdit } from "@/lib/google/fiche-edit";
import { writeAudit } from "@/lib/services/core/audit";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { requireEstablishment } from "@/lib/services/core/scope";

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
): Promise<{ sent: string[] }> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx))
    throw new GoogleError("Organisation de démonstration : rien n'est envoyé à Google.");
  const l = await linkedLocation(ctx, establishmentId, dbx);
  if (!l)
    throw new GoogleError("Aucune fiche Google reliée à cet établissement (Marketing › Google › Connexion Google).");
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const current = await readFiche(token, l.location, f);
  const patch = buildFichePatch(current, changes);
  if (!patch) return { sent: [] };
  await patchFiche(token, l.location, patch, f);
  // Infos de la fiche gardées pour « Ma fiche » : relues à la prochaine synchronisation (marquées à relire).
  const cfg = (l.conn.publicConfig ?? {}) as GoogleEstConfig;
  if (cfg.insights)
    await dbx
      .update(schema.integrationConnections)
      .set({ publicConfig: { ...cfg, insights: { ...cfg.insights, fetchedAt: new Date(0).toISOString() } } })
      .where(eq(schema.integrationConnections.id, l.conn.id));
  const pick = (o: FicheEdit | FicheChanges) =>
    Object.fromEntries(
      patch.updateMask.map((m) => {
        const k = m.startsWith("profile")
          ? "description"
          : m.startsWith("phone")
            ? "phone"
            : m === "websiteUri"
              ? "website"
              : "hours";
        return [k, (o as Record<string, unknown>)[k] ?? null];
      }),
    );
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "google.fiche_update",
    entityType: "establishment",
    entityId: establishmentId,
    before: pick(current),
    after: { ...pick(changes), updateMask: patch.updateMask },
  });
  return { sent: patch.updateMask };
}
