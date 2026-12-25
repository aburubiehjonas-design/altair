"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { myHelpHref } from "./open";

/** Lien « Aide » de Mon espace : l'aide s'ouvre sur les gestes de la page que le salarié avait sous les yeux (tour 35). */
export function MyHelpLink({ className, label, children }: { className: string; label?: string; children: ReactNode }) {
  return (
    <Link prefetch={false} href={myHelpHref(usePathname() ?? "")} aria-label={label} className={className}>
      {children}
    </Link>
  );
}
