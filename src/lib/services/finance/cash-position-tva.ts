/** Trésorerie : TVA estimée de chaque période de déclaration. Jamais une déclaration : Pennylane ou l'expert-comptable font foi. */

import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance";
import { netVat, vatPeriods, type VatRegime } from "@/lib/bank/cash-rules";
import { CLOSED_DAYS } from "@/lib/bank/habitual";
import { addDays } from "@/lib/reservations/rules";
import {
  daysBetween,
  frDay,
  txCategories,
  type Rec,
  type Synced,
  type CashScope,
  type DueItem,
  type VatEstimate,
} from "@/lib/services/finance/cash-position-commun";

/** Au-delà de cet écart avec l'échéance, un prélèvement ou un flux de TVA concerne une autre période. */
const PAID_EARLY_DAYS = 12;

type Periode = ReturnType<typeof vatPeriods>[number];
/** Période de déclaration, lue jusqu'à `upTo` (hier au plus). Les avertissements s'ajoutent à `w`. */
type Lecture = { p: Periode; upTo: string; w: string[] };

const joursDe = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
const dansPeriode = ({ p, upTo }: Lecture) => {
  return (r: Rec) => !!r.date && r.date >= p.from && r.date <= upTo && r.paymentStatus !== "unknown";
};

/** TVA des ventes de caisse et des factures clients. `soldTo` : dernier jour de vente lu, si la suite manque. */
async function tvaCollectee({ ctx, establishmentId, today, dbx }: CashScope, l: Lecture, customers: Rec[]) {
  const { p, upTo, w } = l;
  const e = schema.salesEntries;
  const [s] = await dbx
    .select({
      v: sql<string | null>`sum(${e.vatAmount})::text`,
      last: sql<string | null>`max(${e.businessDate})::text`,
    })
    .from(e)
    .where(
      and(
        eq(e.organizationId, ctx.organizationId),
        eq(e.establishmentId, establishmentId),
        gte(e.businessDate, p.from),
        lte(e.businessDate, upTo),
      ),
    );
  const custTax = customers.filter(dansPeriode(l));
  let collected: Money | null = s?.v ? Money.of(s.v) : null;
  if (!collected) w.push("Aucune vente de caisse sur la période : TVA collectée sur les ventes inconnue.");
  // Ventes importées jusqu'au 5 et période lue jusqu'au 24 : sans le dire, la TVA collectée de 5 jours passait pour celle
  // de 24 (C19-117). Quelques jours de fermeture ne comptent pas.
  const soldTo = s?.last && daysBetween(s.last, upTo) > CLOSED_DAYS ? s.last : null;
  if (soldTo)
    w.push(
      `Dernière vente de caisse lue le ${frDay(soldTo)} : ${p.to < today ? "TVA à payer peut-être sous-estimée" : "TVA collectée prolongée à partir de ces seuls jours"}.`,
    );
  const custNoTax = custTax.filter((r) => !r.tax).length;
  if (custNoTax)
    w.push(
      `${pluriel(custNoTax, "facture client", "factures client")} sans TVA lue dans Pennylane : TVA collectée et TVA à payer peut-être sous-estimées.`,
    );
  if (custTax.length)
    collected = (collected ?? Money.zero()).add(Money.sum(custTax.map((r) => Money.of(r.tax ?? "0"))));
  return { collected, sales: s?.v ?? null, soldTo };
}

/** TVA des factures fournisseurs lues dans Pennylane, ou saisies dans ALTAIR si Pennylane n'est pas lu. */
async function tvaDeductible(
  { ctx, establishmentId, dbx }: CashScope,
  l: Lecture,
  suppliers: Rec[],
  synced: Synced,
  duplicated: (r: Rec) => boolean,
) {
  const { p, upTo, w } = l;
  const inP = dansPeriode(l);
  const i = schema.purchaseInvoices;
  if (synced("supplier_invoice")) {
    // Facture reçue deux fois : sa TVA ne se déduit qu'une fois (C19-144), comme elle ne se paie qu'une fois.
    const twice = suppliers.filter((r) => inP(r) && duplicated(r));
    const inPeriod = suppliers.filter((r) => inP(r) && !duplicated(r));
    if (twice.length)
      w.push(
        `${pluriel(twice.length, "facture reçue deux fois", "factures reçues deux fois")} : TVA déduite une seule fois, à vérifier dans À payer.`,
      );
    // FIN-12 : une facture sans TVA lisible n'est pas « 0 € de TVA » : elle est signalée.
    const noTax = inPeriod.filter((r) => r.tax === null || r.tax === undefined || r.tax === "").length;
    if (noTax)
      w.push(
        `${noTax} facture${noTax > 1 ? "s" : ""} fournisseur sans TVA lue dans Pennylane : TVA déductible sous-estimée, TVA à payer peut-être surestimée.`,
      );
    return Money.sum(
      inPeriod.filter((r) => r.tax !== null && r.tax !== undefined && r.tax !== "").map((r) => Money.of(r.tax!)),
    );
  }
  const [pi] = await dbx
    .select({
      v: sql<string>`coalesce(sum(case when ${i.kind} = 'credit_note' then -${i.totalVat} else ${i.totalVat} end), 0)::text`,
    })
    .from(i)
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        isNull(i.cancelledAt),
        gte(i.invoiceDate, p.from),
        lte(i.invoiceDate, upTo),
      ),
    );
  w.push("TVA déductible calculée sur les factures saisies dans ALTAIR (Pennylane non lu).");
  return Money.of(pi?.v ?? "0");
}

/** Rend les périodes estimées et ajoute la TVA à payer à l'échéancier `due`. */
export async function estimatedVat(
  scope: CashScope,
  settings: { vatRegime: VatRegime | null; vatDueDay: number | null },
  { suppliers, customers, plTx }: { suppliers: Rec[]; customers: Rec[]; plTx: Rec[] },
  synced: Synced,
  duplicated: (r: Rec) => boolean,
  due: DueItem[],
) {
  const { today, end } = scope;
  const vat: VatEstimate[] = [];
  // TVA prélevée quelques jours avant le jour renseigné : elle est déjà sortie du solde, la prévoir la comptait deux fois (C19-252).
  const vatDebits = plTx.filter(
    (r) =>
      !!r.date &&
      r.date <= today &&
      !!r.amount &&
      Money.of(r.amount).isNegative() &&
      [r.label ?? "", ...txCategories(r)].some((x) => /\btva/i.test(x)),
  );
  if (settings.vatRegime && settings.vatDueDay) {
    for (const p of vatPeriods(settings.vatRegime, settings.vatDueDay, today, end)) {
      let w: string[] = [];
      const upTo = p.to < today ? p.to : addDays(today, -1);
      const elapsed = joursDe(p.from, upTo);
      const length = joursDe(p.from, p.to);
      const lecture = { p, upTo, w };
      const ventes = await tvaCollectee(scope, lecture, customers);
      const { soldTo } = ventes;
      let { collected } = ventes;
      let deductible: Money | null = await tvaDeductible(scope, lecture, suppliers, synced, duplicated);
      const partial = p.to >= today;
      let net: string | null = collected ? netVat(collected.toFixed(), deductible.toFixed()) : null;
      if (net && partial) {
        if (elapsed >= 7) {
          // Chaque côté est prolongé à partir des jours réellement lus.
          const salesDaysRead = soldTo ? daysBetween(p.from, soldTo) + 1 : elapsed;
          const sold = Money.of(ventes.sales ?? "0");
          net = sold
            .mul(length)
            .div(salesDaysRead)
            .add(collected!.sub(sold).sub(deductible).mul(length).div(elapsed))
            .round()
            .toFixed();
          w.push(
            `Période en cours : montant extrapolé sur ${pluriel(Math.round(elapsed), "jour écoulé")} sur ${Math.round(length)}.`,
          );
        } else net = null;
      }
      // C19-003 : une période à venir (ou commencée depuis moins de 7 jours) reprend le rythme de la période estimée juste
      // avant ; la laisser vide faisait disparaître une TVA à payer des prévisions à 60 et 90 jours.
      if (elapsed < 7) {
        const prev = vat.at(-1);
        const prevLength = prev ? joursDe(prev.period.from, prev.period.to) : 0;
        collected = null;
        deductible = null;
        if (prev?.net) {
          net = Money.of(prev.net).mul(length).div(prevLength).round().toFixed();
          w = [
            `Période à venir ou trop récente : montant repris au prorata de la période du ${frDay(prev.period.from)} au ${frDay(prev.period.to)}.`,
          ];
        } else {
          net = null;
          w = ["Période trop récente pour estimer la TVA."];
        }
      }
      const paid = vatDebits.find((r) => r.date! > p.to && r.date! >= addDays(p.dueDate, -PAID_EARLY_DAYS));
      if (paid) w.push(`TVA prélevée le ${frDay(paid.date!)} : déjà dans le solde, non recomptée dans la prévision.`);
      // TVA saisie dans Flux prévus autour de la même échéance : le montant saisi l'emporte sur l'estimation (C19-255).
      const typed = due.find(
        (d) =>
          d.kind === "prevu" &&
          Money.of(d.amount).isNegative() &&
          /\btva/i.test(d.label) &&
          Math.abs(daysBetween(d.date, p.dueDate)) <= PAID_EARLY_DAYS,
      );
      if (!paid && typed)
        w.push(`TVA déjà saisie dans Flux prévus le ${frDay(typed.date)} : ce montant compte, pas l'estimation.`);
      vat.push({
        period: { from: p.from, to: p.to },
        dueDate: p.dueDate,
        collected: collected?.toFixed() ?? null,
        deductible: deductible?.toFixed() ?? null,
        net,
        partial,
        warnings: w,
      });
      if (!paid && !typed && net && !Money.of(net).isNegative() && !Money.of(net).isZero())
        due.push({
          date: p.dueDate,
          amount: Money.of(net).negate().toFixed(),
          label: `TVA estimée ${frDay(p.from)} → ${frDay(p.to)}`,
          kind: "tva",
          overdue: false,
          source: "Estimation ALTAIR",
          estimated: true,
          ref: null,
        });
    }
  }
  return vat;
}
