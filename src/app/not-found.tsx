import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">404</p><h1 className="mt-2 text-xl font-semibold">Page introuvable</h1>
      <Link href="/" className={buttonClass("secondary") + " mt-6"}>Retour à l&apos;accueil</Link></div>
    </main>
  );
}
