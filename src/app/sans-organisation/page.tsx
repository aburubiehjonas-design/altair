import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MyDataGroup } from "../(app)/profil/compte-lignes";
import { logoutAction } from "../login/actions";
import { AuthShell } from "../inscription/shell";
import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { Button, buttonClass } from "@/components/ui/primitives";
import { currentSession } from "@/lib/auth/session";
import { accountOverview } from "@/lib/services/account/my-account";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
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
  // Accès fermé, le compte existe encore : la personne garde la main sur ses données et peut le supprimer (C18-047).
  const account = s && !s.assistance && !suspended ? await accountOverview(s.user.id) : null;
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const steps = suspended
    ? null
    : ["Demandez à votre responsable de rouvrir votre accès.", "Touchez Réessayer : la page vous laisse entrer."];
  return (
    <AuthShell
      title={suspended ? "Accès suspendu" : "Votre accès est fermé"}
      subtitle={suspended ? undefined : "Ce compte n'est relié à aucun restaurant."}
    >
      {/* Accès retiré : le planning gardé pour la lecture sans réseau quitte aussi le téléphone. */}
      {s && <ClearOfflineCopy />}
      <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
        {steps ? (
          <ol className="space-y-3">
            {steps.map((t, i) => (
              <li key={t} className="flex items-start gap-3 text-sm text-fg">
                <span
                  aria-hidden
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-bold text-accent"
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-fg">{SUSPENDED_MESSAGE}</p>
        )}
        {/* Page relue en entier : l'accès a pu être rouvert depuis. */}
        <Link href="/" prefetch={false} className={`${buttonClass("primary")} mt-5 w-full`}>
          Réessayer
        </Link>
      </div>
      {s && (
        <div className="mt-6 text-center">
          <p className="text-sm text-muted">Compte connecté</p>
          <p className="text-sm font-semibold text-fg [overflow-wrap:anywhere]">{s.user.email ?? s.user.displayName}</p>
          <p className="mt-1 text-xs text-muted">Ce n&apos;est pas le bon ? Déconnectez-vous et ouvrez l&apos;autre.</p>
        </div>
      )}
      <form action={logoutAction} className="mt-3 [&_button]:w-full">
        <InstalledAppField />
        <Button variant="secondary">Se déconnecter</Button>
      </form>
      {account && (
        <div className="mt-10">
          <MyDataGroup account={account} assistance={false} orgs={[]} inApp={!!app} />
        </div>
      )}
    </AuthShell>
  );
}
