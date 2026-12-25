import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "../login/actions";
import { AltairMark } from "@/components/brand/logo";
import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { Button, buttonClass } from "@/components/ui/primitives";
import { currentSession } from "@/lib/auth/session";
import { SUSPENDED_MESSAGE, blockedBySuspension } from "@/lib/services/platform/platform";

export const metadata = { title: "Accès fermé" };

/**
 * Compte relié à aucun restaurant : le plus souvent un salarié dont l'accès vient d'être retiré, parfois pendant qu'il
 * utilise l'appli (appli Planning, tour 39). Le compte affiché aide à voir une erreur de compte ; l'accès rouvert, la page
 * laisse entrer.
 */
export default async function NoOrganization() {
  const s = await currentSession();
  if (s?.ctx && s.org) redirect("/");
  // Organisation suspendue par la plateforme : on l'explique plutôt que de laisser croire à un compte sans organisation.
  const suspended = s ? await blockedBySuspension(s.user.id) : false;
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      {/* Accès retiré : le planning gardé pour la lecture sans réseau quitte aussi le téléphone. */}
      {s && <ClearOfflineCopy />}
      <div className="max-w-md">
        <AltairMark className="mx-auto mb-4 h-10 w-10" title="ALTAIR" />
        <h1 className="text-xl font-semibold">{suspended ? "Accès suspendu" : "Votre accès est fermé"}</h1>
        <p className="mt-2 text-sm text-muted">
          {suspended
            ? SUSPENDED_MESSAGE
            : "Ce compte n'est relié à aucun restaurant. Demandez à votre responsable de rouvrir votre accès, puis réessayez."}
        </p>
        {s && (
          <p className="mt-2 break-words text-sm text-muted">Compte connecté : {s.user.email ?? s.user.displayName}</p>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {/* Page relue en entier : l'accès a pu être rouvert depuis. */}
          <Link href="/" prefetch={false} className={buttonClass("primary")}>
            Réessayer
          </Link>
          <form action={logoutAction}>
            <InstalledAppField />
            <Button variant="secondary">Se déconnecter</Button>
          </form>
        </div>
      </div>
    </main>
  );
}
