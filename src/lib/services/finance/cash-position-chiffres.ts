/** Trésorerie : les six chiffres affichés, avec leur source, leur formule et leurs réserves. */

import { pluriel } from "@/lib/format/pluriel";
import { Money, type Figure } from "@/lib/finance";
import { projectBalance, type Flow } from "@/lib/bank/rules";
import { type VatRegime } from "@/lib/bank/cash-rules";
import { frDay, type Synced, type DueItem, type VatEstimate, sum } from "@/lib/services/finance/cash-position-commun";
import { type AltairInvoice } from "@/lib/services/finance/cash-position-mouvements";

export function cashFigures({
  today,
  end,
  horizon,
  lastSyncAt,
  isDemo,
  synced,
  settings,
  balance,
  balanceSource,
  balanceWarnings,
  proj,
  breach,
  payables,
  receivables,
  vat,
  salesFlows,
  salesNote,
  altairUnpaid,
  notes: { payableNotes, receivableNotes, supplierCreditNotes, habitualWarnings },
}: {
  today: string;
  end: string;
  horizon: number;
  lastSyncAt: string | null;
  isDemo: boolean;
  synced: Synced;
  settings: { vatRegime: VatRegime | null };
  balance: string | null;
  balanceSource: "pennylane" | "releves" | "none";
  balanceWarnings: string[];
  proj: ReturnType<typeof projectBalance> | null;
  breach: { date: string } | null;
  payables: DueItem[];
  receivables: DueItem[];
  vat: VatEstimate[];
  salesFlows: Flow[];
  salesNote: string;
  altairUnpaid: AltairInvoice[];
  notes: {
    payableNotes: string[];
    receivableNotes: string[];
    supplierCreditNotes: string[];
    habitualWarnings: string[];
  };
}) {
  const nextVat = vat.find((v) => v.dueDate >= today) ?? null;
  const fig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    formula: string,
    sources: string[],
    extra: Partial<Figure> = {},
  ): Figure => ({
    key,
    label,
    value,
    unit: "EUR",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : status === "forecast" || status === "estimated" ? "low" : "medium",
    formula,
    sources,
    period: { from: today, to: end },
    lastSyncAt,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: [],
    isDemo,
    ...extra,
  });
  const srcBalance =
    balanceSource === "pennylane"
      ? ["Pennylane › comptes bancaires (lecture seule)"]
      : balanceSource === "releves"
        ? ["Relevés bancaires importés (secours)"]
        : [];
  return {
    balance: fig(
      "cash.balance",
      "Solde bancaire",
      balance,
      "real_unvalidated",
      balanceSource === "pennylane"
        ? "Somme des soldes des comptes bancaires en euros lus dans Pennylane"
        : "Solde d'ouverture + opérations des relevés importés",
      srcBalance,
      {
        period: { from: today, to: today },
        warnings:
          balance === null
            ? balanceWarnings.length
              ? balanceWarnings
              : ["Aucun compte bancaire : connectez Pennylane (droit « Comptes bancaires » en lecture)."]
            : balanceWarnings,
      },
    ),
    end: fig(
      "cash.forecast_end",
      `Solde prévu dans ${horizon} jours`,
      proj?.end ?? null,
      "forecast",
      "Solde actuel + factures à payer et à encaisser à leur échéance + flux prévus + TVA estimée + encaissements de ventes estimés + sorties habituelles (salaires, cotisations, loyer, achats…)",
      [
        ...srcBalance,
        "Factures Pennylane",
        "Flux prévus",
        ...(vat.length ? ["TVA estimée"] : []),
        ...(salesFlows.length ? ["Historique des encaissements"] : []),
      ],
      {
        warnings: [
          salesNote,
          ...payableNotes,
          ...receivableNotes,
          ...supplierCreditNotes,
          ...habitualWarnings,
          ...(settings.vatRegime ? [] : ["Régime de TVA non renseigné : la TVA à payer n'est pas dans la prévision."]),
        ],
      },
    ),
    low: fig(
      "cash.forecast_low",
      "Point le plus bas",
      proj?.low.balance ?? null,
      "forecast",
      proj ? `Solde prévu le plus bas, le ${frDay(proj.low.date)}` : "Solde prévu le plus bas",
      ["Prévision de trésorerie"],
      { warnings: breach ? [`Passage sous le seuil d'alerte le ${frDay(breach.date)}.`] : [] },
    ),
    payables: fig(
      "cash.payables",
      `Fournisseurs à payer sous ${horizon} j`,
      synced("supplier_invoice") || altairUnpaid.length ? Money.of(sum(payables)).negate().toFixed() : null,
      "real_unvalidated",
      "Reste à payer TTC des factures fournisseurs non payées dont l'échéance tombe dans la période (en retard comprises), avoirs du même fournisseur déduits",
      [synced("supplier_invoice") ? "Pennylane › factures fournisseurs" : "Achats ALTAIR (secours)"],
      {
        warnings: [
          ...(payables.some((p) => p.overdue)
            ? [`${pluriel(payables.filter((p) => p.overdue).length, "facture")} en retard.`]
            : []),
          ...payableNotes,
          ...supplierCreditNotes,
        ],
      },
    ),
    receivables: fig(
      "cash.receivables",
      `Clients à encaisser sous ${horizon} j`,
      synced("customer_invoice") ? sum(receivables) : null,
      "real_unvalidated",
      "Reste à encaisser TTC des factures clients non payées dont l'échéance tombe dans la période (en retard comprises)",
      ["Pennylane › factures clients"],
      {
        warnings: [
          ...(receivables.some((p) => p.overdue)
            ? [`${pluriel(receivables.filter((p) => p.overdue).length, "facture")} client en retard.`]
            : synced("customer_invoice")
              ? []
              : ["Factures clients non lues dans Pennylane."]),
          ...receivableNotes,
        ],
      },
    ),
    vat: fig(
      "cash.vat_next",
      nextVat ? `TVA estimée au ${frDay(nextVat.dueDate)}` : "Prochaine TVA",
      nextVat?.net ?? null,
      "estimated",
      "TVA collectée (ventes de caisse + factures clients) − TVA déductible (factures fournisseurs) de la période, extrapolée si la période est en cours. Estimation : la déclaration officielle se fait dans Pennylane ou par l'expert-comptable",
      ["Ventes de caisse", "Pennylane"],
      {
        period: nextVat ? nextVat.period : { from: today, to: end },
        warnings: settings.vatRegime
          ? (nextVat?.warnings ?? ["Aucune échéance de TVA dans la période."])
          : [
              "Renseignez le régime et le jour d'échéance de TVA (avec votre expert-comptable) dans les réglages ci-dessous.",
            ],
      },
    ),
  };
}
