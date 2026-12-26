import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { SHEET_TEMPLATES, positionKey, templateByCode, type SheetSections } from "@/lib/administratif/job-sheets";
import { getJobSheet } from "@/lib/services/administratif/administratif-postes";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { logged } from "@/lib/fallback";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { AdminShell } from "../../admin-shell";
import { choiceLink } from "../../link-button";
import { formChoices } from "../form-data";
import { SheetForm, type SheetDraft } from "../sheet-form";

export const metadata: Metadata = { title: "Administratif · Nouvelle fiche de poste" };

const KITCHEN = ["Cuisine", "Plonge"];
const MODELS = [
  { label: "En salle", list: SHEET_TEMPLATES.filter((x) => !KITCHEN.includes(x.team)) },
  { label: "En cuisine", list: SHEET_TEMPLATES.filter((x) => KITCHEN.includes(x.team)) },
];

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
      detail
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
          <CardTitle hint="La fiche se remplit toute seule, vous corrigez ensuite.">Partir d&apos;un modèle</CardTitle>
          <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
            {MODELS.map(({ label, list }) => (
              <div key={label}>
                <h3 className="mb-1.5 text-meta font-medium text-muted">{label}</h3>
                <ul className="flex flex-wrap gap-2">
                  {list.map((x) => (
                    <li key={x.code}>
                      <Link
                        href={`/administratif/postes/nouvelle${q}&modele=${x.code}#fiche`}
                        aria-current={x.code === t?.code ? "true" : undefined}
                        className={choiceLink(x.code === t?.code)}
                      >
                        {x.code === t?.code && <Check className="h-4 w-4" aria-hidden />}
                        {x.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      )}
      <div id="fiche" className="scroll-mt-24" />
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
