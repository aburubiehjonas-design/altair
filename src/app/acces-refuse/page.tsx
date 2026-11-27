import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";

export default async function Forbidden({ searchParams }: { searchParams: Promise<{ permission?: string }> }) {
  const { permission } = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-md">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-danger">Accès refusé</p>
        <h1 className="mt-2 text-xl font-semibold">Votre rôle ne permet pas d&apos;accéder à cette page.</h1>
        {permission && <p className="mt-2 text-sm text-muted">Permission requise : <code className="text-fg">{permission}</code>. Demandez-la à un administrateur de l&apos;organisation.</p>}
        <Link href="/" className={buttonClass("secondary") + " mt-6"}>Retour à l&apos;accueil</Link>
      </div>
    </main>
  );
}
