import { logoutAction } from "../login/actions";
import { Button } from "@/components/ui/primitives";

export default function NoOrganization() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-md">
        <h1 className="text-xl font-semibold">Aucune organisation associée à ce compte</h1>
        <p className="mt-2 text-sm text-muted">Un administrateur doit vous inviter dans une organisation avant que vous puissiez accéder aux données.</p>
        <form action={logoutAction} className="mt-6"><Button variant="secondary">Se déconnecter</Button></form>
      </div>
    </main>
  );
}
