import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks, Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { salesGuide } from "@/lib/services/administratif/administratif-ventes";
import { EmptyState } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { linkButton } from "../link-button";
import { StepsList } from "./steps-list";
import { VentesShell } from "./ventes-shell";

export const metadata: Metadata = { title: "Administratif · Étapes de vente" };

/** Administratif › Étapes de vente (v0.802) : la consigne de vente, l'affiche A4 et l'accès au QCM. */
export default async function VentesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const g = await salesGuide(s.ctx, est.id);
  const quiz = hasPermission(s.ctx, "team.view");
  const poster = `/administratif/ventes/affiche?e=${est.id}`;
  return (
    <VentesShell
      tab=""
      description={`${pluriel(g.steps.length, "étape")}, version ${g.version}${g.exists ? "" : " (modèle ALTAIR à adapter)"}. La même consigne pour toute la salle.`}
      est={est}
      ests={scope.establishments}
      quiz={quiz}
      results={hasPermission(s.ctx, "team.manage")}
      actions={
        <>
          <a href={poster} target="_blank" rel="noopener" className={linkButton()}>
            <Printer className="h-4 w-4" aria-hidden />
            Imprimer l&apos;affiche
          </a>
          {quiz && (
            <Link href={`/administratif/ventes/qcm?e=${est.id}`} className={linkButton("primary")}>
              <ListChecks className="h-4 w-4" aria-hidden />
              Faire le QCM
            </Link>
          )}
        </>
      }
    >
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <StepsList steps={g.steps} establishmentId={est.id} manage={hasPermission(s.ctx, "compliance.manage")} />
        <a
          href={poster}
          target="_blank"
          rel="noopener"
          className="group max-lg:hidden"
          aria-label="Ouvrir l'affiche A4"
        >
          <span className="block aspect-[210/297] overflow-hidden rounded-md border border-border bg-white shadow-xs group-hover:border-border-strong">
            <span className="block bg-navy px-3 py-2.5 text-white">
              <span className="block text-sm font-bold">Nos étapes de vente</span>
              <span className="block truncate text-[0.6875rem]">{est.name}</span>
            </span>
            <span className="block space-y-1.5 px-3 py-2.5" aria-hidden>
              {g.steps.slice(0, 9).map((x, i) => (
                <span key={x.id} className="block text-[0.5625rem] leading-tight">
                  <span className="block truncate font-bold">
                    {i + 1}. {x.title}
                  </span>
                  <span className="block truncate text-muted">{x.instruction}</span>
                </span>
              ))}
            </span>
          </span>
          <span className="mt-2 block text-xs text-muted">
            L&apos;affiche A4 se refait dès que vous changez une étape.
          </span>
        </a>
      </div>
    </VentesShell>
  );
}
