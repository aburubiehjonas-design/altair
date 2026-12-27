/** Trésorerie des relevés : encaissements de ventes estimés d'après les opérations déjà lues. */

import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { readUntil } from "@/lib/bank/habitual";
import { type Flow } from "@/lib/bank/rules";
import { pluriel } from "@/lib/format/pluriel";
import { addDays } from "@/lib/reservations/rules";
import { activeAccount } from "@/lib/services/finance/bank-commun";

/** `lastOp` : dernière opération lue. L'appelant a vérifié le droit et l'établissement. */
export async function estimatedReceipts(
  ctx: AccessContext,
  establishmentId: string,
  { today, days, lastOp, include }: { today: string; days: number; lastOp: string | null; include: boolean },
  dbx: DB,
) {
  // Encaissements de ventes estimés : moyenne par jour de la semaine sur 8 semaines (catégories « ventes »), seulement avec 4 semaines d'historique.
  const t = schema.bankTransactions;
  // Relevé en retard : la moyenne s'arrête au dernier jour lu (C19-120), sinon les jours pas encore importés comptent pour 0 €.
  const readTo = readUntil(lastOp ? [lastOp] : [], today);
  const histFrom = addDays(readTo, -56);
  const received = await dbx
    .select({ d: t.bookingDate, total: sql<string>`sum(${t.amount})::text` })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.bookingDate, histFrom),
        lte(t.bookingDate, today),
        inArray(t.category, ["ventes_cb", "ventes_especes", "ventes_autres"]),
        sql`${t.amount} > 0`,
        activeAccount(t.accountId),
      ),
    )
    .groupBy(t.bookingDate);
  const hist = received.filter((h) => h.d < readTo);
  // Encaissements du jour déjà lus : ils sont dans le solde (C19-253).
  const todaySales = Money.of(received.find((h) => h.d === today)?.total ?? "0");
  const histDays = hist.length ? (Date.parse(readTo) - Date.parse(hist.map((h) => h.d).sort()[0]!)) / 86_400_000 : 0;
  const salesFlows: Flow[] = [];
  let salesNote: string | null = null;
  if (include && histDays >= 28) {
    // Semaines entières seulement (C19-002) : sinon un jour de semaine compte une fois de plus que le diviseur.
    const weeks = Math.floor(Math.min(56, histDays) / 7);
    const byWeekday = new Map<number, Money>();
    for (const h of hist.filter((x) => x.d >= addDays(readTo, -7 * weeks))) {
      const wd = new Date(`${h.d}T12:00:00Z`).getUTCDay();
      byWeekday.set(wd, (byWeekday.get(wd) ?? Money.zero()).add(Money.of(h.total)));
    }
    for (let k = 0; k < days; k++) {
      const d = addDays(today, k);
      const mean = (byWeekday.get(new Date(`${d}T12:00:00Z`).getUTCDay()) ?? Money.zero()).div(weeks).round();
      const avg = k === 0 ? mean.sub(todaySales) : mean;
      if (!avg.isZero() && !avg.isNegative())
        salesFlows.push({ date: d, amount: avg.toFixed(), label: "Encaissements de ventes estimés", kind: "ventes" });
    }
    salesNote = `Moyenne par jour de la semaine des encaissements de ventes classés sur ${pluriel(weeks, "semaine")}.${readTo < today ? ` Dernière opération lue le ${lastOp!.split("-").reverse().join("/")}.` : ""}`;
  } else if (include)
    salesNote =
      "Pas assez d'historique (4 semaines de relevés classés « ventes ») pour estimer les encaissements : ils ne sont pas comptés.";
  return { salesFlows, salesNote };
}
