import Link from "next/link";
import type { BillingState } from "@/lib/billing/state";

const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" });
/** Le bandeau n'apparaît que le dernier mois : avant, la date est dans Réglages › Abonnement. */
const SHOWN_DAYS = 30;

const WHY = {
  refus: "Paiement refusé. À régler",
  litige: "Paiement contesté. À régler",
  etablissement: "Un établissement n'a pas d'abonnement. À compléter",
} as const;

export function BillingBanner({ state }: { state: BillingState }) {
  const late = state.kind === "impaye";
  if (!late && !(state.kind === "gratuit" && state.daysLeft > 0 && state.daysLeft <= SHOWN_DAYS)) return null;
  return (
    <div
      role="status"
      data-billing-banner={state.kind}
      className={`print:hidden flex items-center justify-center gap-2 px-4 py-1.5 text-center text-xs font-medium ${late ? "bg-danger/10 text-danger" : "bg-info/10 text-info"}`}
    >
      <span>
        {late
          ? `${WHY[state.why]} avant le ${day(state.until)}.`
          : `Votre période gratuite se termine le ${day(state.until)}.`}{" "}
        <Link href="/administration/abonnement" className="underline underline-offset-2">
          {late ? "Ouvrir Abonnement" : "Voir mon abonnement"}
        </Link>
      </span>
    </div>
  );
}
