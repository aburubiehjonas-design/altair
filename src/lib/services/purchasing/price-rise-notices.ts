/**
 * Hausses de prix annoncées (audit 360°, chantier 16, C16-117). Le réglage des Achats dit « ALTAIR vous prévient quand un prix
 * monte de plus que ce pourcentage » ; seul le résumé du lundi, coupé au départ, en parlait. Une notification par semaine au
 * plus, entre 8 h et 20 h (Paris), avec les produits dont le prix PAYÉ vient de passer le seuil. Un prix de catalogue ou de
 * mercuriale n'y est pas : la mercuriale reçue a déjà son alerte. Un produit annoncé se tait 30 jours.
 *
 * Mémoire : le journal d'audit (action price_rise.notice), sans nouvelle table.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { chacun } from "@/lib/ops/chacun";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { organizationPriceRises, type PriceRiseRow } from "@/lib/services/purchasing/price-rises";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";

export const PRICE_RISE_KIND = "hausse_prix";
const ACTION = "price_rise.notice";
const HREF = "/achats/prix/hausses";
const FROM_HOUR = 8,
  TO_HOUR = 20;
/** Une hausse n'est pas urgente : une seule notification par semaine, même si les factures arrivent chaque jour. */
const WEEK_MS = 7 * 86_400_000;
const PRODUCT_QUIET_MS = 30 * 86_400_000;
/** Prix payé plus ancien : ce n'est plus une nouvelle, la page le montre. */
const RECENT_DAYS = 14;

const O = schema.organizations,
  L = schema.auditLog;
/** Dernier jour contrôlé par société : le calcul relit une année d'achats, une fois par jour suffit. */
const checked = new Map<string, string>();

export async function runPriceRiseNotices(
  now = new Date(),
  opts: { hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return 0;
  const today = todayParis(now);
  const orgs = await dbx
    .select({ id: O.id, packs: O.modulePacks })
    .from(O)
    .where(and(eq(O.isDemo, false), isNull(O.suspendedAt), isNull(O.deletedAt)));
  let sent = 0;
  const suite = chacun("hausses de prix");
  for (const o of orgs) {
    if (!opts.force && checked.get(o.id) === today) continue;
    if (!moduleVisible("achats", viewOf({ modulePacks: o.packs }))) continue;
    try {
      if (await notify(o.id, today, now, dbx)) sent++;
      checked.set(o.id, today);
    } catch (e) {
      // Une société en échec n'empêche pas les autres d'être prévenues ; elle est reprise au passage suivant.
      suite.rater(`société ${o.id}`, e);
    }
  }
  suite.conclure();
  return sent;
}

type Told = { at: number; items: string[] }[];
async function toldBefore(org: string, dbx: Pick<DB, "select">): Promise<Told> {
  const rows = await dbx
    .select({ after: L.after })
    .from(L)
    .where(and(eq(L.organizationId, org), eq(L.entityType, "organization"), eq(L.entityId, org), eq(L.action, ACTION)));
  return rows.map((r) => {
    const a = r.after as { at: string; items: string[] };
    return { at: Date.parse(a.at), items: a.items };
  });
}
const tooSoon = (told: Told, now: Date) => told.some((t) => now.getTime() - t.at < WEEK_MS);

async function notify(org: string, today: string, now: Date, dbx: DB): Promise<boolean> {
  if (tooSoon(await toldBefore(org, dbx), now)) return false;
  // Chacun ne voit que ses restaurants : même périmètre, même calcul et même message.
  const groups = new Map<string, { users: string[]; rows: PriceRiseRow[] }>();
  for (const userId of await membersWith(dbx, org, "purchases.manage")) {
    const ctx = await loadAccessContext(userId, org, dbx);
    if (!ctx || !hasPermission(ctx, "purchases.view")) continue;
    const key = ctx.establishmentIds === null ? "*" : [...ctx.establishmentIds].sort().join();
    const g = groups.get(key);
    if (g) {
      g.users.push(userId);
      continue;
    }
    const { rows } = await organizationPriceRises(ctx, today, {}, dbx);
    groups.set(key, {
      users: [userId],
      rows: rows.filter((r) => {
        const c = r.measure.current;
        return r.alert && !!c && c.source !== "catalogue" && c.date >= addDays(today, -RECENT_DAYS);
      }),
    });
  }
  if (![...groups.values()].some((g) => g.rows.length)) return false;
  return dbx.transaction(async (tx) => {
    // Deux passages du planificateur en même temps : un seul envoie.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ACTION}:${org}`}))`);
    const told = await toldBefore(org, tx);
    if (tooSoon(told, now)) return false;
    const quiet = new Set(told.filter((t) => now.getTime() - t.at < PRODUCT_QUIET_MS).flatMap((t) => t.items));
    const announced = new Set<string>();
    for (const { users, rows } of groups.values()) {
      const fresh = rows.filter((r) => !quiet.has(r.item.id));
      if (!fresh.length) continue;
      await settleNotifications(tx, org, { kinds: [PRICE_RISE_KIND], userIds: users });
      const r = await dispatchNotification(tx, org, users, {
        category: "hausses_prix",
        kind: PRICE_RISE_KIND,
        ...priceRiseText(fresh.map((x) => ({ name: x.item.name, pct: x.measure.pct!.toNumber() }))),
        href: HREF,
      });
      // Sujet coupé par tous : rien n'est noté, l'alerte partira s'il est rallumé.
      if (reachedSomeone(r)) for (const x of fresh) announced.add(x.item.id);
    }
    if (!announced.size) return false;
    await writeAudit(tx, {
      organizationId: org,
      userId: null,
      action: ACTION,
      entityType: "organization",
      entityId: org,
      after: { at: now.toISOString(), items: [...announced] },
      source: "planificateur",
    });
    return true;
  });
}

const SHOWN = 5;
/** Plus forte hausse d'abord. Ni prix ni fournisseur : le texte s'affiche sur un téléphone verrouillé. */
export function priceRiseText(list: readonly { name: string; pct: number }[]): { title: string; body: string } {
  const rows = [...list].sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name, "fr"));
  const up = (x: { pct: number }) => `+${String(x.pct).replace(".", ",")} %`;
  if (rows.length === 1)
    return { title: `Prix en hausse : ${rows[0]!.name} ${up(rows[0]!)}`, body: "Voyez les plats touchés." };
  const more = rows.length - SHOWN;
  return {
    title: `${pluriel(rows.length, "produit")} en hausse de prix`,
    body:
      rows
        .slice(0, SHOWN)
        .map((x) => `${x.name} ${up(x)}`)
        .join(" · ") + (more > 0 ? ` · et ${pluriel(more, "autre")}` : ""),
  };
}
