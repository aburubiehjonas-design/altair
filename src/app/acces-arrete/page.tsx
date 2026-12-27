import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentBilling, currentSession, currentTablet, tabletStopped } from "@/lib/auth/session";
import { Button } from "@/components/ui/primitives";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { logoutAction } from "../login/actions";

export const metadata: Metadata = { title: "Accès arrêté", robots: { index: false } };

/**
 * Compte sans abonnement, vu par l'équipe, une tablette ou une application des stores : message neutre, sans prix ni lien
 * d'achat (règle des stores). Le propriétaire, sur le site, arrive directement sur la page Abonnement.
 */
export default async function AccessStopped() {
  const s = await currentSession();
  // Une tablette appairée n'a pas de session hors de ses pages : elle garde le message tant que son module est arrêté.
  const t = s ? null : await currentTablet();
  if (t && !(await tabletStopped(t))) redirect("/tablette");
  if (s && (await currentBilling())?.kind !== "coupe") redirect("/");
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center" data-acces-arrete>
      <div className="max-w-md">
        <h1 className="text-xl font-semibold">
          {t ? "Cet appareil est arrêté" : "L'accès de votre établissement est arrêté"}
        </h1>
        <p className="mt-2 text-sm text-muted">
          Vos données sont conservées. Demandez au propriétaire du compte de se connecter à ALTAIR depuis un ordinateur
          pour rouvrir l&apos;accès.
        </p>
        {t && (
          <Link
            href="/tablette"
            className="mt-6 inline-flex min-h-11 items-center rounded-btn border border-border px-4 text-sm font-medium"
          >
            Réessayer
          </Link>
        )}
        <p className="mt-4 text-sm">
          <Link
            href="/assistance"
            className="inline-flex min-h-11 items-center font-medium text-accent hover:underline"
          >
            Une question ? Écrire ou appeler ALTAIR
          </Link>
        </p>
        {s && !s.tablet && (
          <form action={logoutAction} className="mt-6">
            <InstalledAppField />
            <Button variant="secondary">Se déconnecter</Button>
          </form>
        )}
      </div>
    </main>
  );
}
