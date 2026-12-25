import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { AdminShell } from "../admin-shell";

const BASE = "/administratif/ventes";
/** En-tête commun des trois pages : Étapes, QCM, Résultats (selon les droits du compte). */
export function VentesShell({
  tab,
  description,
  est,
  ests,
  steps = true,
  quiz,
  results,
  actions,
  children,
}: {
  tab: "" | "/qcm" | "/resultats";
  description: ReactNode;
  est: { id: string };
  ests: { id: string; name: string }[];
  steps?: boolean;
  quiz: boolean;
  results: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const tabs = [
    { path: "", label: "Étapes", show: steps },
    { path: "/qcm", label: "QCM", show: quiz },
    { path: "/resultats", label: "Résultats", show: results },
  ].filter((t) => t.show);
  return (
    <AdminShell
      path={BASE + tab}
      title="Étapes de vente"
      description={description}
      est={est}
      ests={ests}
      actions={actions}
    >
      {tabs.length > 1 && (
        <nav aria-label="Étapes de vente" className="mb-5 flex gap-1 border-b border-border print:hidden">
          {tabs.map((t) => (
            <Link
              key={t.path}
              href={`${BASE}${t.path}?e=${est.id}`}
              aria-current={t.path === tab ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex h-11 items-center border-b-2 px-4 text-sm font-semibold",
                t.path === tab ? "border-accent text-accent" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}
      {children}
    </AdminShell>
  );
}
