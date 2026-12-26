import { PhoneMore } from "@/components/ui/phone-more";
import { cn } from "@/components/ui/cn";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ContratDuLaboratoire } from "./contrat";
import { Alertes, Chiffres } from "./etat";
import { NoterPassage } from "./noter";
import { FichePassage } from "./registre";

export const metadata: Metadata = { title: "Prélèvements laboratoire" };

/** Prélèvements laboratoire (v0.252) : passages, rapports et contrat, sur le modèle des nuisibles. */
export default async function LabPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const o = est ? await labOverview(s.ctx, est.id) : null;
  const c = o?.contract ?? null;
  // Venu de l'accueil pour noter un résultat (C08-212) : le passage est visé, son formulaire ouvert, la liste dépliée s'il est plus bas.
  const vise = typeof sp.resultat === "string" ? (o?.visits.findIndex((v) => v.id === sp.resultat) ?? -1) : -1;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Prélèvements laboratoire"
        description="Le contrat du laboratoire et chaque passage : date, ce qui a été prélevé, le rapport (photo ou PDF) et le résultat. Tout reste au registre."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/laboratoire"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {/* C01-056 : le formulaire est sous le registre au téléphone et sur tablette ; un bouton y mène directement. */}
            {canRecord && est && (
              <a href="#noter" className={cn(buttonClass("primary"), "xl:hidden")}>
                Noter un passage
              </a>
            )}
          </>
        }
      />
      {!est || !o ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <Alertes o={o} c={c} canManage={canManage} />
            <Chiffres o={o} c={c} />
            <h2 className="pt-2 text-body font-semibold text-fg">Registre des passages (3&nbsp;ans)</h2>
            {!o.visits.length ? (
              <EmptyState title="Aucun passage enregistré">
                Notez le prochain passage du laboratoire avec le formulaire.
              </EmptyState>
            ) : (
              // C01-282 : trois ans de passages faisaient plus de 13 000 px ; dix, puis un bouton. Tout sort à l'impression.
              <PhoneMore count={o.visits.length} step={10} partout ouvert={vise >= 10}>
                <ul className="space-y-4">
                  {o.visits.map((v) => (
                    <li key={v.id} id={`passage-${v.id}`} className="scroll-mt-20">
                      <FichePassage v={v} ouvert={v.id === sp.resultat} canRecord={canRecord} canManage={canManage} />
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </div>
          <div id="noter" className="scroll-mt-20 space-y-4 xl:self-start">
            {canRecord && <NoterPassage establishmentId={est.id} />}
            <ContratDuLaboratoire o={o} c={c} establishmentId={est.id} canManage={canManage} />
          </div>
        </div>
      )}
    </>
  );
}
