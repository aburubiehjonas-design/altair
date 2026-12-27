/** Trésorerie : ventes de la caisse par jour, et encaissements estimés à partir du passé. */

import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { CARD_METHOD, CASH_METHOD, paymentLabel } from "@/lib/finance/payment-kind";
import { type Flow } from "@/lib/bank/rules";
import { type SalesDay } from "@/lib/bank/cash-rules";
import { readUntil } from "@/lib/bank/habitual";
import { addDays } from "@/lib/reservations/rules";
import { daysBetween, frDay, type CashTx } from "@/lib/services/finance/cash-position-commun";

/** Environ quatre-vingts restaurants par processus : une année de jours, quelques moyens de paiement. */
const KEPT_DAILY_SALES = new LectureGardee<{ d: string; m: string | null; total: string }[]>((v) => v.length, 100_000);

/**
 * Ventes par jour et moyen de paiement noté sur la ligne, dans les deux formats de fichier : le détaillé peut aussi le noter
 * sur l'article (C19-309). Un ticket réglé par des lignes de paiement n'en porte aucun : rien n'est compté deux fois.
 * L'accueil les additionnait à chaque ouverture, sa plus longue requête : gardées tant qu'aucune vente de la période n'a
 * changé (C10-062).
 */
export function dailySales(org: string, establishmentId: string, from: string, to: string, dbx: DB = defaultDb) {
  const e = schema.salesEntries;
  const read = () =>
    dbx
      .select({ d: e.businessDate, m: e.paymentMethod, total: sql<string>`sum(${e.amountTtc})::text` })
      .from(e)
      .where(
        and(
          eq(e.organizationId, org),
          eq(e.establishmentId, establishmentId),
          gte(e.businessDate, from),
          lte(e.businessDate, to),
        ),
      )
      .groupBy(e.businessDate, e.paymentMethod);
  if (dbx !== defaultDb) return read();
  return KEPT_DAILY_SALES.lire(
    `${org}|${establishmentId}|${from}|${to}`,
    () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: [establishmentId], jours: { from, to } }]),
    read,
  );
}

/** Encaissements de la caisse par jour (carte et espèces), lignes de paiement et moyens notés sur les ventes réunis. */
export async function salesDays(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<SalesDay[]> {
  const p = schema.salesPayments;
  const [pay, lines] = await Promise.all([
    dbx
      .select({ d: p.businessDate, m: p.method, total: sql<string>`sum(${p.amountTtc})::text` })
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, establishmentId),
          gte(p.businessDate, from),
          lte(p.businessDate, to),
        ),
      )
      .groupBy(p.businessDate, p.method),
    dailySales(ctx.organizationId, establishmentId, from, to, dbx),
  ]);
  const days = new Map<string, { card: Money; cash: Money }>();
  for (const x of [...pay, ...lines]) {
    const m = paymentLabel(x.m ?? "");
    const cur = days.get(x.d) ?? { card: Money.zero(), cash: Money.zero() };
    if (CARD_METHOD.test(m)) cur.card = cur.card.add(Money.of(x.total));
    else if (CASH_METHOD.test(m)) cur.cash = cur.cash.add(Money.of(x.total));
    days.set(x.d, cur);
  }
  return [...days]
    .map(([date, v]) => ({ date, card: v.card.toFixed(), cash: v.cash.toFixed() }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Encaissements de ventes estimés : moyenne par jour de la semaine (8 semaines) des transactions « ventes », sinon de la caisse décalée d'un jour. */
export function estimatedSales(today: string, horizon: number, sales: SalesDay[], txs: CashTx[]) {
  const salesFlows: Flow[] = [];
  let salesNote: string;
  const byWd = new Map<number, Money>();
  // Caisse importée à la main, en retard : les jours pas encore importés comptaient comme des jours à 0 € et faisaient
  // baisser la moyenne (C19-117). Elle s'arrête au dernier jour lu, sans remonter au-delà d'un mois.
  const lastSold = sales.filter((d) => d.date < today).at(-1)?.date ?? null;
  const readTo = readUntil(
    sales.map((d) => d.date),
    today,
  );
  // Même règle pour les transactions, quand Pennylane ne reçoit plus la banque depuis quelques jours (C19-120).
  const bankTo = readUntil(
    txs.map((t) => t.date),
    today,
  );
  const salesTx = txs.filter(
    (t) =>
      t.category?.startsWith("ventes") &&
      t.date >= addDays(bankTo, -56) &&
      t.date < bankTo &&
      !Money.of(t.amount).isNegative() &&
      !(t.match?.kind === "invoice"),
  );
  const span = (dates: string[]) =>
    dates.length ? (Date.parse(bankTo) - Date.parse(dates.sort()[0]!)) / 86_400_000 : 0;
  const wd = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  let basis: "transactions" | "caisse" | null = null;
  let weeks = 8;
  let unpaidHistory = false;
  const txSpan = span(salesTx.map((t) => t.date));
  if (txSpan >= 28) {
    // C19-002 : semaines entières seulement, sinon un jour de semaine compte une fois de plus que le diviseur.
    weeks = Math.floor(Math.min(56, txSpan) / 7);
    const from = addDays(bankTo, -7 * weeks);
    for (const t of salesTx.filter((x) => x.date >= from))
      byWd.set(wd(t.date), (byWd.get(wd(t.date)) ?? Money.zero()).add(Money.of(t.amount)));
    basis = "transactions";
  } else {
    const hist = sales.filter((d) => d.date >= addDays(readTo, -56) && d.date < readTo);
    const hSpan = hist.length ? daysBetween(hist[0]!.date, readTo) : 0;
    // Ventes importées sans le détail des paiements : la moyenne serait nulle alors que la note dirait les ventes comptées.
    const paid = hist.some((d) => !Money.of(d.card).add(Money.of(d.cash)).isZero());
    if (hSpan >= 28 && !paid) unpaidHistory = true;
    if (hSpan >= 28 && paid) {
      weeks = Math.floor(Math.min(56, hSpan) / 7);
      const from = addDays(readTo, -7 * weeks);
      for (const d of hist.filter((x) => x.date >= from)) {
        const k = wd(addDays(d.date, 1));
        byWd.set(k, (byWd.get(k) ?? Money.zero()).add(Money.of(d.card)).add(Money.of(d.cash)));
      }
      basis = "caisse";
    }
  }
  if (basis) {
    // Encaissements du jour déjà lus : ils sont dans le solde, seul le reste de la journée est estimé (C19-253).
    const received = Money.sum(
      txs
        .filter((t) => t.date === today && t.category?.startsWith("ventes") && t.match?.kind !== "invoice")
        .map((t) => Money.of(t.amount)),
    );
    for (let k = 0; k < horizon; k++) {
      const d = addDays(today, k);
      const mean = (byWd.get(wd(d)) ?? Money.zero()).div(weeks).round();
      const avg = k === 0 ? mean.sub(received) : mean;
      if (!avg.isZero() && !avg.isNegative())
        salesFlows.push({ date: d, amount: avg.toFixed(), label: "Encaissements de ventes estimés", kind: "ventes" });
    }
    salesNote =
      basis === "transactions"
        ? `Moyenne par jour de la semaine des encaissements de ventes lus dans Pennylane sur ${pluriel(weeks, "semaine")}.${bankTo < today ? ` Dernière transaction lue le ${frDay(addDays(bankTo, -1))}.` : ""}`
        : `Moyenne par jour de la semaine des paiements carte et espèces de la caisse sur ${pluriel(weeks, "semaine")} (encaissés le lendemain).${readTo < today ? ` Dernière vente lue le ${frDay(lastSold!)}.` : ""}`;
  } else
    salesNote = unpaidHistory
      ? "Les ventes importées ne disent pas comment elles ont été payées : encaissements futurs non comptés, le solde réel sera plus haut."
      : "Pas assez d'historique (4 semaines d'encaissements ou de ventes de caisse) : encaissements futurs non comptés.";
  return { salesFlows, salesNote, basis };
}
