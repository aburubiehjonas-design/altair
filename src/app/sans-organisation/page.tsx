import { logoutAction } from "../login/actions";
import { Button } from "@/components/ui/primitives";
import { currentSession } from "@/lib/auth/session";
import { SUSPENDED_MESSAGE, blockedBySuspension } from "@/lib/services/platform/platform";

export default async function NoOrganization() {
  const s = await currentSession();
  // Organisation suspendue par la plateforme : on l'explique plutôt que de laisser croire à un compte sans organisation.
  const suspended = s ? await blockedBySuspension(s.user.id) : false;
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-md">
        <h1 className="text-xl font-semibold">
          {suspended ? "Accès suspendu" : "Aucune organisation associée à ce compte"}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {suspended
            ? SUSPENDED_MESSAGE
            : "Un administrateur doit vous inviter dans une organisation avant que vous puissiez accéder aux données."}
        </p>
        <form action={logoutAction} className="mt-6">
          <Button variant="secondary">Se déconnecter</Button>
        </form>
      </div>
    </main>
  );
}
