import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";
import { currentSession } from "@/lib/auth/session";
import { permissionLabel } from "@/lib/auth/permission-catalog";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { accessAdmins } from "@/lib/services/members";

/** « Accès refusé » en langage simple (UX-001) : le droit manquant en clair et les personnes qui peuvent l'accorder. */
export default async function Forbidden({ searchParams }: { searchParams: Promise<{ permission?: string }> }) {
  const { permission } = await searchParams;
  const known = permission && (PERMISSIONS as readonly string[]).includes(permission) ? permission : null;
  const s = await currentSession().catch(() => null);
  const admins = s?.ctx ? await accessAdmins(s.ctx).catch(() => []) : [];
  const who = admins.length ? admins.join(", ") : "le propriétaire ou un administrateur de votre organisation";
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-md">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-danger">Accès refusé</p>
        <h1 className="mt-2 text-xl font-semibold">Cette page n&apos;est pas ouverte à votre compte.</h1>
        {known && <p className="mt-2 text-sm text-muted">Il faut l&apos;accès « {permissionLabel(known)} ».</p>}
        <p className="mt-2 text-sm text-muted">Pour l&apos;obtenir, demandez à {who}.</p>
        <Link href="/" className={buttonClass("secondary") + " mt-6"}>Retour à l&apos;accueil</Link>
      </div>
    </main>
  );
}
