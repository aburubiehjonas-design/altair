import { Money } from "@/lib/finance";
import { eurFigure, missingFigure } from "@/lib/reports/closing";

type Deposit = { status: string; depositAmount: string | null; depositReceivedOn: string | null };

function expectedDeposit(quote: Deposit): Money | null {
  if (quote.depositAmount === null) return null;
  const amount = Money.of(quote.depositAmount).round();
  return amount.compare(Money.zero()) > 0 ? amount : null;
}

export function isDepositPending(quote: Deposit): boolean {
  return quote.status === "accepte" && !quote.depositReceivedOn && expectedDeposit(quote) !== null;
}

/** Montants commerciaux du devis et situation comptable maintenus distincts. */
export function quotePaymentFigures(
  quote: Deposit & { id: string; number: string; totalTtc: string; issuedOn: string },
  today: string,
  isDemo: boolean,
) {
  const options = {
    period: { from: quote.issuedOn, to: today },
    sources: [`Devis ALTAIR ${quote.number}`],
    evidence: [quote.id],
    isDemo,
  };
  const prefix = `commercial.payment.${quote.id}`;
  const total = Money.of(quote.totalTtc).round();
  const deposit = expectedDeposit(quote);
  const figures = [
    eurFigure(`${prefix}.agreed`, "Devis accepté TTC", total, {
      ...options,
      formula: "Total TTC du devis accepté",
      status: "real_unvalidated",
    }),
  ];

  if (deposit) {
    figures.push(
      eurFigure(`${prefix}.deposit`, "Acompte prévu TTC", deposit, {
        ...options,
        formula: "Montant de l’acompte fixé dans le devis accepté",
        status: "forecast",
        reliability: "medium",
      }),
      eurFigure(`${prefix}.planned_balance`, "Solde prévu après cet acompte", total.sub(deposit), {
        ...options,
        formula: "Total TTC du devis accepté moins acompte prévu",
        status: "forecast",
        reliability: "medium",
      }),
    );
  }

  figures.push(
    missingFigure(
      `${prefix}.actual_balance`,
      "Reste réellement à encaisser",
      "EUR",
      "Facture et règlements à rapprocher dans Pennylane.",
      {
        ...options,
        formula: "Total facturé moins règlements confirmés",
        sources: ["Pennylane, comptabilité officielle"],
        evidence: [],
      },
    ),
  );

  return { figures, hasDeposit: deposit !== null };
}
