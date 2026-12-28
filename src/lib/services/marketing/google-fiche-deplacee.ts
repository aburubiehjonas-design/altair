/**
 * Fiche Google passée sous un autre compte (d'un compte personnel à un groupe d'établissements, par exemple) : c'est la même
 * fiche, seul le début de son adresse chez Google change (« accounts/1/locations/9 » → « accounts/2/locations/9 »). Les avis,
 * les réponses et les réglages restent ; les adresses gardées par ALTAIR suivent (C21-277).
 */
import { and, eq, like, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import {
  GoogleError,
  listAccounts,
  listLocations,
  type GoogleFetcher,
  type GoogleLocation,
} from "@/lib/google/business";
import { locationId } from "@/lib/google/insights";
import { writeAudit } from "@/lib/services/core/audit";
import { accessToken, locationOf, type GoogleEstConfig, type Tx } from "@/lib/services/marketing/google-connection";

const C = schema.integrationConnections;
/** Google est interrogé au plus une fois par heure pour retrouver une fiche refusée. */
const SEARCH_INTERVAL_MS = 3_600_000;

/** Toutes les fiches des comptes accessibles ; un compte refusé est nommé dans `skipped` et ne cache pas les autres. */
export async function toutesLesFiches(token: string, f?: GoogleFetcher, skipped: string[] = []) {
  const out: GoogleLocation[] = [];
  let refused: unknown = null;
  for (const a of await listAccounts(token, f)) {
    try {
      out.push(...(await listLocations(token, a.name, f)));
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      refused = e;
      skipped.push(a.accountName ?? a.name);
    }
  }
  if (!out.length && refused) throw refused;
  return out;
}

export const memeFiche = (a: string | null, b: string | null) => !!a && !!b && locationId(a) === locationId(b);

/** Réglages gardés quand l'adresse change : la reprise des anciens avis repart du début, son jeton valait pour l'ancienne. */
export const reglagesSuivis = (cfg: GoogleEstConfig, loc: GoogleLocation): GoogleEstConfig => ({
  ...cfg,
  accountName: loc.accountName,
  locationName: loc.locationName,
  ...(cfg.locationName === loc.locationName
    ? {}
    : { backfillToken: null, backfillDone: false, backfillCheckedAt: null, accessAlertAt: null }),
});

/** Adresses gardées par ALTAIR (avis, actualités, photos) : même fiche, nouveau compte. */
export async function suivreAdresses(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  from: string,
  to: string,
) {
  const V = schema.reviews,
    G = schema.googlePosts,
    L = schema.googleListingPhotos;
  const under = `${from.replace(/[\\%_]/g, "\\$&")}/%`;
  const moved = (col: typeof V.externalName | typeof G.googleName | typeof L.googleName) =>
    sql`${to}::text || substr(${col}, ${from.length + 1}::int)`;
  await tx
    .update(V)
    .set({ externalName: moved(V.externalName) })
    .where(
      and(eq(V.organizationId, organizationId), eq(V.establishmentId, establishmentId), like(V.externalName, under)),
    );
  await tx
    .update(G)
    .set({ googleName: moved(G.googleName) })
    .where(
      and(eq(G.organizationId, organizationId), eq(G.establishmentId, establishmentId), like(G.googleName, under)),
    );
  // Photo déjà envoyée aussi sous la nouvelle adresse : cette ligne-là fait foi, l'ancienne reste telle quelle.
  await tx
    .update(L)
    .set({
      locationName: to,
      googleName: sql`CASE WHEN ${like(L.googleName, under)} THEN ${moved(L.googleName)} ELSE ${L.googleName} END`,
    })
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.establishmentId, establishmentId),
        eq(L.locationName, from),
        sql`NOT EXISTS (SELECT 1 FROM google_listing_photos twin WHERE twin.establishment_id = ${L.establishmentId} AND twin.media_id = ${L.mediaId} AND twin.location_name = ${to})`,
      ),
    );
}

/**
 * La fiche suivie est refusée ou introuvable : la même fiche est cherchée sous un autre compte de la connexion et suivie d'elle-même.
 * Vrai si elle a été retrouvée. Une erreur de Google pendant la recherche ne cache pas celle de la lecture.
 */
export async function retrouverFiche(
  conn: typeof C.$inferSelect,
  userId: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<boolean> {
  const cfg = (conn.publicConfig ?? {}) as GoogleEstConfig;
  const from = locationOf(conn);
  if (!from || !conn.establishmentId) return false;
  if (cfg.moveCheckedAt && now.getTime() - Date.parse(cfg.moveCheckedAt) < SEARCH_INTERVAL_MS) return false;
  let found: GoogleLocation | undefined;
  try {
    const all = await toutesLesFiches(await accessToken(conn.organizationId, dbx, f, now), f);
    // Encore listée à l'ancienne adresse : elle n'a pas changé de compte, le refus a une autre cause.
    if (!all.some((l) => l.locationName === from)) found = all.find((l) => memeFiche(l.locationName, from));
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
  }
  return dbx.transaction(async (tx) => {
    const [mine] = await tx.select().from(C).where(eq(C.id, conn.id)).for("update");
    if (!mine || locationOf(mine) !== from) return false; // autre choix fait entre-temps
    const kept = { ...((mine.publicConfig ?? {}) as GoogleEstConfig), moveCheckedAt: now.toISOString() };
    await tx
      .update(C)
      .set({ publicConfig: found ? reglagesSuivis(kept, found) : kept })
      .where(eq(C.id, conn.id));
    if (!found) return false;
    await suivreAdresses(tx, conn.organizationId, conn.establishmentId!, from, found.locationName);
    await writeAudit(tx, {
      organizationId: conn.organizationId,
      userId,
      action: "google.location_set",
      entityType: "establishment",
      entityId: conn.establishmentId!,
      before: { location: from },
      after: { location: found.locationName, moved: true },
    });
    return true;
  });
}
