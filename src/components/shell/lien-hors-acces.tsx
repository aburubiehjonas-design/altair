"use client";
import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";

/** Affiché tant que l'adresse porte encore le restaurant du lien : le cadre des pages n'est pas redessiné par un lien. */
export function LienHorsAcces({ e, children }: { e: string; children: ReactNode }) {
  if (useSearchParams().get("e") !== e) return null;
  return (
    <p
      role="status"
      data-lien-hors-acces
      className="mb-4 flex items-start gap-3 rounded-2xl border border-warning/40 bg-surface px-4 py-3 text-sm text-fg print:hidden"
    >
      <TriangleAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
