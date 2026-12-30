/** Xiaohongshu : profil, faits du restaurant, menus et photos, partagés. */
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { and, eq, isNull, isNotNull, or, gte, asc, sql, ne, inArray, desc } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { requireEstablishment } from "@/lib/services/core/scope";
import { shownHours } from "@/lib/seo/consistency";
import { googleListingWeek } from "@/lib/services/marketing/seo";
import { closedDays, dishStillServed, namesAnotherPlace } from "@/lib/services/marketing/post-facts";
import { parisDay, addDaysIso } from "@/lib/social/rules";
import { openingHours } from "@/lib/seo/rules";
import { toDecimal } from "@/lib/finance";
import {
  AUTO_TIME,
  type XhsFacts,
  hoursSentences,
  isParis,
  FRENCH_STYLES,
  type Subject,
} from "@/lib/xiaohongshu/rules";

export const P = schema.xiaohongshuPosts,
  F = schema.xiaohongshuProfiles,
  M = schema.mediaAssets,
  E = schema.establishments,
  R = schema.recipes;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Row = typeof P.$inferSelect;
export class XiaohongshuError extends DomainError {}
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];
export const notFound = () => new XiaohongshuError("Publication introuvable.", { code: "introuvable" });

/* ──────────────── Compte et réglages ──────────────── */

export const DEFAULTS = {
  accountName: null as string | null,
  accountKey: null as string | null,
  autoPhotos: false,
  autoClosures: false,
  autoMenus: false,
  autoInstagram: false,
  remindPublish: true,
  remindComments: true,
  autoReady: false,
  autoWeekdays: [2, 5] as number[],
  autoTime: AUTO_TIME,
  menuZh: false,
  alipay: false,
  dishNames: {} as Record<string, string>,
};
export type XhsProfile = typeof DEFAULTS & { linked: boolean };

export async function loadProfile(organizationId: string, establishmentId: string, dbx: DB | Tx): Promise<XhsProfile> {
  const [r] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.establishmentId, establishmentId), eq(F.organizationId, organizationId)));
  return { ...DEFAULTS, ...(r ?? {}), linked: !!r?.accountKey };
}

/* ──────────────── Faits du restaurant ──────────────── */

export async function loadFacts(
  organizationId: string,
  establishmentId: string,
  profile: XhsProfile,
  now: Date,
  dbx: DB,
): Promise<XhsFacts> {
  const S = schema.reservationServices;
  const today = parisDay(now);
  const [[e], googleWeek, services, prices, closed] = await allFor(dbx, [
    () =>
      dbx
        .select({ line: E.addressLine, postalCode: E.postalCode, city: E.city, style: E.restaurantStyle })
        .from(E)
        .where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId))),
    () => googleListingWeek(organizationId, establishmentId, dbx),
    () =>
      dbx
        .select()
        .from(S)
        .where(and(eq(S.organizationId, organizationId), eq(S.establishmentId, establishmentId), eq(S.active, true))),
    () =>
      dbx
        .select({ price: R.sellingPriceTtc })
        .from(R)
        .where(
          and(
            eq(R.organizationId, organizationId),
            isNull(R.archivedAt),
            eq(R.course, "plat"),
            isNotNull(R.sellingPriceTtc),
          ),
        ),
    () => closedDays(organizationId, establishmentId, today, addDaysIso(today, 90), dbx),
  ]);
  const h = hoursSentences(shownHours(googleWeek, openingHours(services)));
  const list = prices
    .map((p) => p.price!)
    .filter((p) => toDecimal(p).gt(toDecimal("0")))
    .sort((a, b) => toDecimal(a).cmp(toDecimal(b)));
  const town = [e?.postalCode, e?.city].filter(Boolean).join(" ");
  return {
    paris: isParis(e?.postalCode, e?.city),
    french: !!e?.style && FRENCH_STYLES.includes(e.style),
    address: e?.line ? [e.line, town].filter(Boolean).join(", ") : null,
    hoursZh: h.zh,
    hoursFr: h.fr,
    mains: list.length ? { min: list[0]!, max: list.at(-1)! } : null,
    menuZh: profile.menuZh,
    alipay: profile.alipay,
    closedDays: closed,
  };
}

type SetMenu = typeof schema.setMenus.$inferSelect;
export const menuSubject = (
  m: Pick<SetMenu, "name" | "lines" | "courses" | "availableFrom" | "availableTo">,
): Extract<Subject, { kind: "menu" }> => ({
  kind: "menu",
  name: m.name,
  price: m.lines.length === 1 ? m.lines[0]!.unitPriceTtc : null,
  courses: m.courses.length,
  from: m.availableFrom,
  to: m.availableTo,
});

export function activeMenus(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const N = schema.setMenus;
  return dbx
    .select()
    .from(N)
    .where(
      and(
        eq(N.organizationId, organizationId),
        eq(N.establishmentId, establishmentId),
        eq(N.active, true),
        or(isNull(N.availableTo), gte(N.availableTo, today)),
      ),
    )
    .orderBy(asc(N.name))
    .limit(100);
}

/** Photos de l'établissement (sans les produits d'achat) : jamais montrées sur Xiaohongshu d'abord. */
export async function photoQueue(organizationId: string, establishmentId: string, limit: number, dbx: DB) {
  // Dernière publication de chaque photo, calculée une fois pour toutes (et non photo par photo), comme pour Instagram.
  const uses = sql`(SELECT u.media_id, max(xp.scheduled_at) AS last_use FROM xiaohongshu_posts xp CROSS JOIN LATERAL unnest(xp.media_ids) AS u(media_id) WHERE xp.organization_id = ${organizationId} AND xp.establishment_id = ${establishmentId} AND xp.status <> 'annulee' GROUP BY u.media_id) AS uses`;
  const lastUse = sql<Date | null>`uses.last_use`;
  const rows = await dbx
    .select({ id: M.id, title: M.title, recipeId: M.recipeId, createdAt: M.createdAt, lastUse })
    .from(M)
    .leftJoin(uses, sql`uses.media_id = ${M.id}`)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        dishStillServed,
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(sql`${lastUse} ASC NULLS FIRST`, desc(M.createdAt), asc(M.id))
    .limit(limit);
  // Une photo incomplète ne se publie pas : ni proposée, ni prise seule (C04-466).
  const cut = await photosCoupees(
    organizationId,
    rows.map((r) => r.id),
    dbx,
  );
  return rows.filter((r) => !cut.has(r.id)).map((r) => ({ ...r, lastUse: r.lastUse ? new Date(r.lastUse) : null }));
}

/** Prochaine photo jamais utilisée ni écartée, ou null : « Publier les jours choisis » n'a alors plus rien à préparer. */
export async function freshPhoto(org: string, est: string, dbx: DB) {
  const dropped = new Set(
    (
      await dbx
        .select({ ids: P.mediaIds })
        .from(P)
        .where(
          and(eq(P.organizationId, org), eq(P.establishmentId, est), eq(P.source, "photo"), eq(P.status, "annulee")),
        )
    ).flatMap((x) => x.ids),
  );
  const elsewhere = await namesAnotherPlace(org, est, dbx);
  return (
    (await photoQueue(org, est, PHOTO_LIBRARY_MAX, dbx)).find(
      (q) => !q.lastUse && !dropped.has(q.id) && !elsewhere(q.title),
    ) ?? null
  );
}

/* ──────────────── Publications ──────────────── */

/** `tenir` : la ligne reste à nous jusqu'à la fin de la transaction, le contrôle « rien n'a changé » vaut encore à l'écriture. */
export async function loadPost(ctx: AccessContext, id: string, dbx: DB | Tx, tenir = false): Promise<Row> {
  if (!isUuid(id)) throw notFound();
  const q = dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  const [r] = tenir ? await q.for("no key update") : await q;
  if (!r) throw notFound();
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}
