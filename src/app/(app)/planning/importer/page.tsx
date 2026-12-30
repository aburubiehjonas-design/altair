import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { isCalendarDay } from "@/lib/format/date-heure";
import { deLieu } from "@/lib/format/lieu";
import { equipeHorsPlanning } from "@/lib/services/team/planning-hors";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { LienIci } from "@/components/ui/lien-ici";
import { Alert, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { PlanningImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importer un planning" };

/** Planning tenu dans Excel ou exporté d'un autre logiciel (tour 253) : aperçu, puis shifts en brouillon. */
export default async function ImportPlanningPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const monday = mondayOf(typeof sp.semaine === "string" && isCalendarDay(sp.semaine) ? sp.semaine : todayParis());
  const hors = est ? await equipeHorsPlanning(s.ctx, est.id, addDays(monday, 6)) : null;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Importer un planning"
        description="Déposez votre planning Excel ou l'export de votre ancien logiciel : ALTAIR lit les jours et les horaires, montre un aperçu, puis ajoute les shifts en brouillon."
        actions={
          <LienIci
            href={est ? `/planning?e=${est.id}&semaine=${monday}` : "/planning"}
            className={cn(buttonClass("secondary", "sm"), "max-sm:hidden")}
          >
            Retour au planning
          </LienIci>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card className="max-w-3xl">
          {!hors?.effectif && (
            <div className="mb-4">
              <Alert tone="warning" title="Ajoutez d'abord votre équipe">
                Les horaires du fichier sont posés sur les salariés {deLieu(est.name)}, et il n&apos;y en a pas encore.{" "}
                <Link href="/equipe/importer" className="font-semibold underline" data-import-equipe>
                  Importer mon équipe
                </Link>
              </Alert>
            </div>
          )}
          <PlanningImportForm
            establishments={scope.establishments.map((e) => ({ id: e.id, name: e.name }))}
            establishmentId={est.id}
            monday={monday}
          />
        </Card>
      )}
    </>
  );
}
