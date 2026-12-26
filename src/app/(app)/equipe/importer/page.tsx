import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/account/structure";
import { cn } from "@/components/ui/cn";
import { Card, EmptyState, Label, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { importEmployeesAction } from "./import-actions";
import { SetupImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importer son équipe" };

/**
 * Audit RH R-22 (v0.438) : toute l'équipe en une fois depuis un fichier (export de l'ancien logiciel, de la paie ou un
 * tableur). Aperçu d'abord, puis import tout ou rien ; le contrat est créé quand la ligne donne poste, type et entrée.
 */
export default async function ImportTeamPage() {
  const s = await requirePage("team.manage");
  const ests = await listEstablishments(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Importer son équipe"
        description="Déposez la liste de vos salariés : ALTAIR reconnaît les colonnes, montre un aperçu, puis crée les fiches et les contrats."
        actions={
          <LienIci href="/equipe" className={cn(buttonClass("secondary", "sm"), "max-sm:hidden")}>
            Retour à l&apos;équipe
          </LienIci>
        }
      />
      {!ests.length ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card className="max-w-3xl" data-team-import>
          <ol className="mb-4 space-y-1 text-sm text-fg">
            <li>
              1.{" "}
              <a
                href="/equipe/importer/modele"
                download
                className="font-semibold text-accent hover:underline"
                data-import-model
              >
                Téléchargez le modèle
              </a>{" "}
              ou prenez l&apos;export de votre ancien logiciel.
            </li>
            <li>2. Déposez le fichier et regardez l&apos;aperçu : rien n&apos;est créé.</li>
            <li>3. Cliquez « Importer ».</li>
          </ol>
          <SetupImportForm
            action={importEmployeesAction}
            hint={
              <>
                Obligatoire : Prénom et Nom. Pour créer le contrat : Poste, Type de contrat, Date d&apos;entrée (et
                Heures par semaine, Taux horaire brut, Date de fin pour un CDD). Les personnes déjà présentes sont
                ignorées. Sécurité sociale et IBAN ne sont jamais lus depuis un fichier.
              </>
            }
          >
            {ests.length > 1 ? (
              <div className="max-w-sm">
                <Label htmlFor="imp-est" required>
                  Établissement
                </Label>
                <Select id="imp-est" name="establishmentId" defaultValue={ests[0]!.e.id}>
                  {ests.map((r) => (
                    <option key={r.e.id} value={r.e.id}>
                      {r.e.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <input type="hidden" name="establishmentId" value={ests[0]!.e.id} />
            )}
          </SetupImportForm>
        </Card>
      )}
    </>
  );
}
