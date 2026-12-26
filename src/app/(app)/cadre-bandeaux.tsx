/** Bandeaux au-dessus de l'en-tête : assistance, fermeture, abonnement, annonce, démonstration (voir `layout.tsx`). */
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { closureDate } from "@/lib/services/account/account-closure";
import { FlaskConical, LifeBuoy } from "lucide-react";
import { BillingBanner } from "@/components/shell/billing-banner";
import type { currentBilling, requirePage } from "@/lib/auth/session";
import { annonceErreursLueAction } from "./actions";
import { SUIVI_ERREURS_DEBUT_LABEL } from "@/lib/site/legal";
import { logoutAction } from "../login/actions";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { AssistanceTimeLeft } from "@/components/shell/plus-tard";

export function Bandeaux({
  s,
  billing,
  annonceErreurs,
}: {
  s: Awaited<ReturnType<typeof requirePage>>;
  /** Null dans une application des stores : le bandeau de l'offre n'y paraît jamais. */ billing: Awaited<
    ReturnType<typeof currentBilling>
  >;
  annonceErreurs: boolean;
}) {
  return (
    <>
      {/* Assistance de l'administrateur ALTAIR (connecté sur le compte du client) : toujours visible, « Quitter » ramène à la console. */}
      {s.assistance && (
        <div
          role="status"
          data-assistance
          className="print:hidden flex items-center justify-center gap-3 bg-accent px-4 py-1.5 text-xs font-medium text-white"
        >
          <LifeBuoy className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            Assistance · {s.org.name} · {s.user.displayName}
          </span>
          <AssistanceTimeLeft expiresAt={s.assistance.expiresAt.toISOString()} />
          <form action={logoutAction}>
            <FormPending />
            <InstalledAppField />
            <button
              type="submit"
              className="rounded-full bg-white px-3 py-0.5 text-xs font-semibold text-accent hover:bg-white/90"
            >
              Quitter
            </button>
          </form>
        </div>
      )}
      {/* Fermeture demandée par le propriétaire (AUTONOMIE-004) : rappel visible, annulable jusqu'au jour J. */}
      {s.org.closureRequestedAt && s.ctx?.role === "owner" && (
        <div
          role="status"
          data-closure-banner
          className="print:hidden flex items-center justify-center gap-2 bg-danger/10 px-4 py-1.5 text-center text-xs font-medium text-danger"
        >
          <span>
            Fermeture du compte le{" "}
            {closureDate(s.org.closureRequestedAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.{" "}
            <Link href="/administration/fermer" className="underline underline-offset-2">
              Annuler
            </Link>
          </span>
        </div>
      )}
      {/* Offre payante : fin proche de la période gratuite ou paiement refusé. Jamais dans une application des stores. */}
      {s.ctx.role === "owner" && billing && <BillingBanner state={billing} />}
      {annonceErreurs && (
        <div
          role="status"
          data-annonce-erreurs
          className="print:hidden flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-info/10 px-4 py-1.5 text-center text-xs font-medium text-fg min-[20rem]:max-sm:flex-nowrap max-sm:justify-between max-sm:text-left"
        >
          <span>
            À partir du {SUIVI_ERREURS_DEBUT_LABEL}, le détail technique des pannes sera envoyé à Sentry (Allemagne),
            sans compte ni restaurant.{" "}
            <Link href="/sous-traitance" className="underline underline-offset-2">
              En savoir plus
            </Link>
          </span>
          <form action={annonceErreursLueAction} className="shrink-0">
            <FormPending />
            <button
              type="submit"
              className="inline-flex min-h-6 shrink-0 items-center rounded-full border border-border bg-surface px-3 py-0.5 text-xs font-semibold pointer-coarse:min-h-11"
            >
              Compris
            </button>
          </form>
        </div>
      )}
      {s.org.isDemo && (
        <div
          role="status"
          className="print:hidden flex items-center justify-center gap-2 bg-demo/10 px-4 py-1.5 text-center text-xs font-medium text-demo"
        >
          <FlaskConical className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden />
          <span>
            ENVIRONNEMENT DE DÉMONSTRATION — données fictives isolées de vos vraies données ; certains comptes y sont
            affichés comme reliés, d&apos;autres non. Rien n&apos;est envoyé à l&apos;extérieur.
          </span>
        </div>
      )}
    </>
  );
}
