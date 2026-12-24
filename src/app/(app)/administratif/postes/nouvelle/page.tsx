import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { SHEET_TEMPLATES, positionKey, templateByCode, type SheetSections } from "@/lib/administratif/job-sheets";
import { getJobSheet } from "@/lib/services/administratif/administratif-postes";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { logged } from "@/lib/fallback";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { AdminShell, linkButton } from "../../admin-shell";
import { formChoices } from "../form-data";
import { SheetForm, type SheetDraft } from "../sheet-form";

export const metadata: Metadata = { title: "Administratif · Nouvelle fiche de poste" };

/** Nouvelle fiche (v0.801) : depuis un modèle (?modele=), une fiche existante (?copie=), un poste (?poste=) ou un PDF (?mode=pdf). */
export default async function NewSheetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.manage");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const pdf = one("mode") === "pdf";
  const [choices, copy] = await Promise.all([
    formChoices(s.ctx, est.id, null),
    one("copie") ? getJobSheet(s.ctx, one("copie")).catch(logged("fiche-de-poste-copie", null)) : null,
  ]);
  const t = pdf ? null : templateByCode(one("modele"));
  const position = one("poste").slice(0, 80);
  const free = (l: readonly string[]) => l.filter((p) => !choices.taken.has(positionKey(p)));
  const draft: SheetDraft = {
    id: null,
    title: t?.title ?? position,
    team: t?.team ?? copy?.team ?? "",
    positions: t ? free(t.positions) : free(position ? [position] : []),
    mission: t?.mission ?? copy?.mission ?? "",
    sections: (t?.sections as SheetSections | undefined) ?? copy?.sections ?? {},
    pdfName: null,
  };
  const q = `?e=${est.id}`;
  return (
    <AdminShell
      path="/administratif/postes"
      title={pdf ? "Importer une fiche de poste" : "Écrire une fiche de poste"}
      description={
        copy
          ? `Texte repris de « ${copy.title} » : indiquez le nouveau poste et adaptez-le.`
          : pdf
            ? "Votre fiche existe déjà : le PDF est gardé tel quel."
            : "Partez d'un modèle de la restauration et adaptez-le à votre maison."
      }
      est={est}
      ests={scope.establishments}
    >
      {!pdf && !copy && (
        <Card className="mb-5">
          <CardTitle>Partir d&apos;un modèle</CardTitle>
          <ul className="flex flex-wrap gap-2">
            {SHEET_TEMPLATES.map((x) => (
              <li key={x.code}>
                <Link
                  href={`/administratif/postes/nouvelle${q}&modele=${x.code}#fiche`}
                  aria-current={x.code === t?.code ? "true" : undefined}
                  className={cn(linkButton(), x.code === t?.code && "border-accent text-accent")}
                >
                  {x.title}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div id="fiche" />
      <SheetForm
        key={`${est.id}-${one("mode")}-${t?.code ?? ""}-${copy?.id ?? ""}-${position}`}
        draft={draft}
        mode={pdf ? "pdf" : "ecrire"}
        establishmentId={est.id}
        teams={choices.teams}
        positions={choices.positions}
      />
    </AdminShell>
  );
}
