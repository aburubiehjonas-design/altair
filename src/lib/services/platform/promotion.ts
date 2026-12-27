/**
 * « Faire connaître ALTAIR » (Admin ALTAIR, 21/12/2026) : réglages de la communication d'ALTAIR lui-même, rangés dans la
 * ligne unique `platform_settings` (colonne `promotion`).
 * - Adresses des comptes d'ALTAIR sur les réseaux : affichées en bas du site public et annoncées à Google (`sameAs`).
 * - Actions de communication cochées par le porteur (date de la coche).
 * Réglage commun à toute la plateforme : aucune organisation visée ; écriture réservée à l'administrateur ALTAIR,
 * journalisée (writeAudit).
 */
import { lireOuSecours } from "@/lib/site/sans-base";
import { isDeepStrictEqual } from "node:util";
import { todayParis } from "@/lib/web/scope";
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPlatformAdmin, PlatformActionError } from "@/lib/services/platform/platform";
import { ADS_STEPS, GOOGLE_ACTIONS, NETWORKS, POSTS, postId, type Network } from "@/lib/platform/promotion-kit";

type Meta = { ip: string | null };
export type Promotion = { socials: Partial<Record<Network, string>>; done: Record<string, string> };

async function readPromotionUnscoped(dbx: DB = defaultDb): Promise<Promotion> {
  const [row] = await dbx
    .select({ promotion: schema.platformSettings.promotion })
    .from(schema.platformSettings)
    .where(eq(schema.platformSettings.id, 1))
    .limit(1);
  return { socials: { ...(row?.promotion?.socials ?? {}) }, done: { ...(row?.promotion?.done ?? {}) } };
}

/** Lecture des réglages (sans isolation des restaurants : réglage de la plateforme, ADR-180). */
export const readPromotion = (dbx: DB = defaultDb) => withoutTenant(() => readPromotionUnscoped(dbx));

/** Suivi de clic, langue et ancre retirés. Le numéro d'une page Facebook sans nom reste : sans lui, le lien ne mène nulle part. */
function cleanProfileUrl(network: Network, v: string): string {
  const id = network === "facebook" ? /\/profile\.php\?(?:[^#]*&)?id=(\d+)/i.exec(v)?.[1] : undefined;
  const bare = v.replace(/[?#].*$/, "");
  return id ? `${bare}?id=${id}` : bare;
}

/** Contrôle d'une adresse de profil : vide (= retirée) ou adresse https du bon réseau. */
export function normalizeSocialUrl(network: Network, raw: string): string | null {
  const n = NETWORKS.find((x) => x.key === network)!;
  const v = cleanProfileUrl(network, raw.trim().replace(/^http:\/\//i, "https://"));
  if (!v) return null;
  const url = /^https:\/\//i.test(v) ? v : `https://${v}`;
  if (!n.host.test(url)) {
    throw new PlatformActionError(
      `Adresse ${n.label} non reconnue : collez l'adresse du profil, par exemple celle de la barre d'adresse.`,
    );
  }
  return url.replace(/\/$/, "");
}

async function write(
  adminUserId: string,
  action: string,
  next: (p: Promotion) => Promotion,
  meta: Meta,
  dbx: DB,
): Promise<Promotion> {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    // Ligne unique relue sous verrou : deux coches simultanées ne s'effacent plus l'une l'autre.
    await tx.insert(schema.platformSettings).values({ id: 1 }).onConflictDoNothing();
    await tx
      .select({ id: schema.platformSettings.id })
      .from(schema.platformSettings)
      .where(eq(schema.platformSettings.id, 1))
      .for("no key update");
    const before = await readPromotionUnscoped(tx as unknown as DB);
    const after = next(before);
    // Rien de nouveau (page restée ouverte, double appui) : ni écriture ni ligne de journal (C14-093).
    if (isDeepStrictEqual(before, after)) return before;
    await tx
      .update(schema.platformSettings)
      .set({ promotion: after, updatedBy: adminUserId, updatedAt: new Date() })
      .where(eq(schema.platformSettings.id, 1));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action,
      entityType: "platform_settings",
      entityId: "1",
      before,
      after,
      ip: meta.ip,
    });
    return after;
  });
}

/** Enregistre les adresses des réseaux d'ALTAIR (toutes vérifiées avant d'écrire quoi que ce soit). */
export async function saveSocials(
  adminUserId: string,
  input: Partial<Record<Network, string>>,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  const socials: Partial<Record<Network, string>> = {};
  for (const n of NETWORKS) {
    const url = normalizeSocialUrl(n.key, input[n.key] ?? "");
    if (url) socials[n.key] = url;
  }
  return withoutTenant(() => write(adminUserId, "platform.promotion_socials", (p) => ({ ...p, socials }), meta, dbx));
}

/** Coche ou décoche une action Google, une étape de Google Ads ou une publication du calendrier (identifiant connu seulement). */
export async function setActionDone(
  adminUserId: string,
  actionId: string,
  done: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
  today: string = todayParis(),
) {
  const known =
    GOOGLE_ACTIONS.some((a) => a.id === actionId && !a.doneOn && !a.auto) ||
    POSTS.some((p) => postId(p) === actionId) ||
    ADS_STEPS.some((a) => a.id === actionId);
  if (!known) {
    throw new PlatformActionError("Action inconnue.");
  }
  return withoutTenant(() =>
    write(
      adminUserId,
      done ? "platform.promotion_done" : "platform.promotion_undone",
      (p) => {
        const d = { ...p.done };
        // Déjà cochée : la date où elle a été faite reste.
        if (done) d[actionId] ??= today;
        else delete d[actionId];
        return { ...p, done: d };
      },
      meta,
      dbx,
    ),
  );
}

const TTL_MS = 60_000;
let cached: { at: number; socials: { key: Network; label: string; url: string }[] } | null = null;

/** Comptes d'ALTAIR pour le site public (pied de page, données structurées), gardés une minute en mémoire. */
export async function publicSocials(now: number = Date.now()) {
  if (cached && now - cached.at < TTL_MS) return cached.socials;
  // Le site public s'affiche même si la base ne répond pas : avec les derniers liens connus, sinon sans eux.
  const socials = await lireOuSecours(
    "réseaux d'ALTAIR",
    async () => {
      const p = await readPromotion();
      return NETWORKS.filter((n) => p.socials[n.key]).map((n) => ({
        key: n.key,
        label: n.label,
        url: p.socials[n.key]!,
      }));
    },
    cached?.socials ?? [],
  );
  cached = { at: now, socials };
  return socials;
}

/** Vide le cache (après un enregistrement, et pour les tests). */
export function resetPublicSocialsCache() {
  cached = null;
}
