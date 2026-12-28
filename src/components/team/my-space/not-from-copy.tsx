"use client";
import { usePageGardee } from "@/lib/pwa/use-page-gardee";

/** État et pointages du jour : cachés sur la copie ouverte sans réseau, ils seraient ceux d'un autre moment (tour 154). */
export function NotFromCopy({ preparedAt, children }: { preparedAt: string; children: React.ReactNode }) {
  return usePageGardee(preparedAt) ? null : children;
}
