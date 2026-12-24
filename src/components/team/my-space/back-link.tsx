import Link from "next/link";
import { ChevronLeft } from "lucide-react";

/** Retour des pages de Mon espace : même place, même couleur et même zone de toucher partout (six variantes avant). */
export function BackLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="-mt-3 inline-flex min-h-11 items-center gap-1 pr-3 text-sm font-medium text-muted hover:text-fg"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden /> {children}
    </Link>
  );
}
