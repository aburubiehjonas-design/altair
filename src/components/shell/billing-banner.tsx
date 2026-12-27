import Link from "next/link";
import type { BillingState } from "@/lib/billing/state";
import { dateFr } from "@/lib/format/premier-du-mois";

const day = (d: Date) => dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(d);
/** Dernier jour gratuit, comme sur la page Abonnement : une période finie à minuit s'arrête la veille. */
const lastFreeMoment = (until: Date) => new Date(until.getTime() - 1);
/** Le dernier jour, « le 27 décembre » se lisait comme une date encore à venir. */
const freeEnd = (until: Date, now: Date) => {
  const last = lastFreeMoment(until);
  if (day(last) === day(now)) return "aujourd'hui";
  return day(last) === day(new Date(now.getTime() + 86_400_000)) ? "demain" : `le ${day(last)}`;
};
/** Le bandeau n'apparaît que le dernier mois : avant, la date est dans Réglages › Abonnement. */
const SHOWN_DAYS = 30;

const WHY = {
  facture: "Une facture est à régler",
  etablissement: "Un restaurant n'a pas d'abonnement. À compléter",
} as const;

export function BillingBanner({ state, now = new Date() }: { state: BillingState; now?: Date }) {
  const late = state.kind === "impaye";
  // Restaurant sans abonnement pendant la période gratuite : la fermeture peut être loin, pas d'alerte rouge des semaines avant.
  if (late && state.why === "etablissement" && state.daysLeft > SHOWN_DAYS) return null;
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
          : `Votre période gratuite se termine ${freeEnd(state.until, now)}.`}{" "}
        <Link href="/administration/abonnement" className="underline underline-offset-2">
          {late ? "Ouvrir Abonnement" : "Voir mon abonnement"}
        </Link>
      </span>
    </div>
  );
}
