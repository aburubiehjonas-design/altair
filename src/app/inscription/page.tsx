import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import Link from "next/link";
import { requestNow } from "@/lib/request-now";
import { redirect } from "next/navigation";
import { currentSession, requestMeta } from "@/lib/auth/session";
import { UNAVAILABLE_MESSAGE, formStamp, signupAvailability } from "@/lib/services/account/signup";
import { LAUNCH_MONTHS, LAUNCH_PLACES, TRIAL_MONTHS } from "@/lib/billing/pricing";
import { sitePageMeta } from "@/lib/site/social";
import { siteLaunchPlaces } from "@/lib/site/launch";
import { AuthShell } from "./shell";
import { SignupForm } from "./signup-form";

/** Le lien d'inscription se partage (WhatsApp, e-mail) : il a son aperçu, comme les pages du site (tour 47). */
export const metadata: Metadata = sitePageMeta({
  title: "Créer un compte",
  description:
    "Créez le compte ALTAIR de votre restaurant : HACCP, planning, achats, marketing et finance. Sans carte bancaire.",
  path: "/inscription",
});
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  if (await currentSession()) redirect("/");
  const [avail, places] = await Promise.all([signupAvailability(), offerShown() ? siteLaunchPlaces() : null]);
  // Marque liée à l'adresse IP qui ouvre la page (même lecture de l'adresse que lors de l'envoi du formulaire).
  const { ip } = await requestMeta();
  return (
    <AuthShell title="Créer un compte" subtitle="Pour votre restaurant." wide>
      {avail.open ? (
        <SignupForm
          stamp={formStamp(requestNow().getTime(), ip)}
          offre={
            <p
              className="rounded-tile border border-success/25 bg-success/8 px-4 py-3 text-center text-sm"
              data-signup-offer
            >
              {offerShown() ? (
                <>
                  {places !== null && places > 0 ? (
                    <>
                      <strong className="font-semibold">
                        {LAUNCH_MONTHS} mois gratuits : {places} place{places > 1 ? "s" : ""} restante
                        {places > 1 ? "s" : ""} sur {LAUNCH_PLACES}.
                      </strong>{" "}
                      Quand elles seront prises, {TRIAL_MONTHS} mois d&apos;essai.
                    </>
                  ) : (
                    <strong className="font-semibold">{TRIAL_MONTHS} mois d&apos;essai gratuit.</strong>
                  )}{" "}
                  Sans carte bancaire.{" "}
                  <Link href="/decouvrir/tarifs" className="text-accent hover:underline">
                    Voir les tarifs
                  </Link>
                </>
              ) : (
                <strong className="font-semibold">Ouvert à tous les restaurants, sans paiement.</strong>
              )}
            </p>
          }
        />
      ) : (
        <div role="status" className="space-y-3 text-sm" data-signup-unavailable>
          <p>{UNAVAILABLE_MESSAGE[avail.reason]}</p>
          <p className="text-muted">Aucun compte n&apos;a été créé et aucune information n&apos;a été enregistrée.</p>
          <Link
            href="/login"
            className="text-accent hover:underline inline-flex min-h-6 items-center pointer-coarse:min-h-11"
          >
            Retour à la connexion
          </Link>
        </div>
      )}
    </AuthShell>
  );
}
