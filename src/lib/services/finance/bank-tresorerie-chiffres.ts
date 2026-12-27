/** Trésorerie des relevés : les quatre chiffres affichés, avec leur formule, leurs sources et leurs avertissements. */

import { Money, type Figure } from "@/lib/finance";
import { type applySupplierCredits, creditNotes } from "@/lib/bank/supplier-credits";
import { type Flow, type projectBalance } from "@/lib/bank/rules";
import { pluriel } from "@/lib/format/pluriel";
import { addDays } from "@/lib/reservations/rules";
import { type listAccounts } from "@/lib/services/finance/bank";
import { type InvoiceFlow } from "@/lib/services/finance/bank-tresorerie-factures";

const baseFigure = (
  key: string,
  label: string,
  value: string | null,
  from: string,
  to: string,
  status: Figure["status"],
  formula: string,
  sources: string[],
  extra: Partial<Figure> = {},
): Figure => ({
  key,
  label,
  value,
  unit: "EUR",
  status,
  reliability: value === null ? "none" : status === "forecast" ? "low" : "medium",
  formula,
  sources,
  period: { from, to },
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
  ...extra,
});

export const sum = (f: readonly Flow[]) => Money.sum(f.map((x) => Money.of(x.amount))).toFixed();

export function treasuryFigures(p: {
  accounts: Awaited<ReturnType<typeof listAccounts>>;
  today: string;
  end: string;
  days: number;
  since: string;
  start: string;
  lastOp: string | null;
  isDemo: boolean;
  proj: ReturnType<typeof projectBalance>;
  breach: { date: string } | null;
  invoiceFlows: readonly InvoiceFlow[];
  salesFlows: readonly Flow[];
  salesNote: string | null;
  planNotes: readonly string[];
  missingOutflows: readonly string[];
  credited: ReturnType<typeof applySupplierCredits>;
}) {
  const { accounts, today, end, days, since, start, lastOp, isDemo, proj, breach } = p;
  const { invoiceFlows, salesFlows, salesNote, planNotes, missingOutflows, credited } = p;
  const lastImport =
    accounts
      .map((a) => a.lastImport)
      .filter((x): x is Date => !!x)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const toClassify = accounts.reduce((a, x) => a + x.toClassify, 0);
  const balanceWarnings = [
    ...(lastOp && lastOp < addDays(today, -7)
      ? [`Dernière opération importée le ${lastOp.split("-").reverse().join("/")} : importez un relevé récent.`]
      : []),
    ...accounts
      .filter((a) => a.statementGap)
      .map(
        (a) =>
          `${a.account.name} : écart de ${a.statementGap} € avec le solde du relevé (vérifiez le solde d'ouverture).`,
      ),
  ];
  return {
    balance: baseFigure(
      "bank.balance",
      "Solde bancaire",
      start,
      since,
      lastOp ?? today,
      "real_unvalidated",
      "Solde d'ouverture de chaque compte + opérations des relevés importés depuis sa date d'ouverture",
      ["Relevés bancaires importés"],
      { lastSyncAt: lastImport?.toISOString() ?? null, warnings: balanceWarnings, isDemo },
    ),
    end: baseFigure(
      "bank.forecast_end",
      `Solde prévu dans ${days} jours`,
      proj.end,
      today,
      end,
      "forecast",
      "Solde actuel + factures fournisseurs à payer + flux prévus" +
        (salesFlows.length
          ? " + encaissements de ventes estimés + sorties habituelles (salaires, cotisations, loyer, achats…)"
          : ""),
      [
        "Relevés bancaires",
        "Factures fournisseurs non payées",
        "Flux prévus",
        ...(salesFlows.length ? ["Historique des encaissements"] : []),
      ],
      {
        isDemo,
        warnings: [
          ...(salesNote ? [salesNote] : []),
          ...planNotes,
          ...(missingOutflows.length
            ? [
                `Solde prévu trop optimiste : ces sorties ne sont ni reconnues dans les relevés ni saisies dans Flux prévus : ${missingOutflows.join(", ")}.`,
              ]
            : []),
          ...creditNotes(credited),
          ...(toClassify ? [`${pluriel(toClassify, "opération")} à classer.`] : []),
        ],
      },
    ),
    low: baseFigure(
      "bank.forecast_low",
      "Point le plus bas",
      proj.low.balance,
      today,
      end,
      "forecast",
      `Solde prévu le plus bas, le ${proj.low.date.split("-").reverse().join("/")}`,
      ["Prévision de trésorerie"],
      {
        isDemo,
        warnings: breach ? [`Passage sous le seuil d'alerte le ${breach.date.split("-").reverse().join("/")}.`] : [],
      },
    ),
    payables: baseFigure(
      "bank.payables",
      "Factures fournisseurs à payer",
      invoiceFlows.length ? Money.of(sum(invoiceFlows)).negate().toFixed() : "0.00",
      today,
      end,
      "real_unvalidated",
      "Somme TTC des factures non payées et non rapprochées dont l'échéance tombe avant la fin de la période (en retard comprises), avoirs du même fournisseur déduits",
      ["Achats › factures fournisseurs"],
      {
        isDemo,
        warnings: [
          ...(invoiceFlows.some((f) => f.overdue)
            ? [
                `${pluriel(invoiceFlows.filter((f) => f.overdue).length, "facture en retard ou déjà payée", "factures en retard ou déjà payées")} hors relevé : à vérifier.`,
              ]
            : []),
          ...creditNotes(credited),
        ],
      },
    ),
  };
}
