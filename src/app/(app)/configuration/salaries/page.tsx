import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EMPLOYEE_FIELDS } from "@/lib/imports/setup-files";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { importEmployeesAction } from "../import-actions";
import { SetupImportForm } from "../import-form";

export const metadata: Metadata = { title: "Salariés : import" };

export default async function EmployeesSetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  return (
    <>
      <PageHeader
        eyebrow="Configuration guidée"
        title="Vos salariés, en une fois"
        description="Exportez la liste de vos salariés depuis votre logiciel de paie ou un tableur, déposez le fichier : ALTAIR reconnaît les colonnes, montre un aperçu et écarte les personnes déjà présentes."
        actions={
          <Link href="/configuration" className={buttonClass("secondary", "sm")}>
            Retour à la configuration
          </Link>
        }
      />
      {!scope.establishments.length ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card className="max-w-3xl">
          <CardTitle hint="Aperçu avant tout enregistrement ; import tout ou rien.">Depuis un fichier</CardTitle>
          <SetupImportForm
            action={importEmployeesAction}
            hint={
              <>
                Colonnes reconnues : {EMPLOYEE_FIELDS.map((f) => f.label).join(", ")}. « Prénom » et « Nom » sont
                obligatoires. Le numéro de sécurité sociale et l&apos;IBAN ne sont jamais lus depuis un fichier : ils se
                saisissent sur la fiche. Les contrats se complètent ensuite sur chaque fiche.
              </>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="imp-est" required>
                  Établissement
                </Label>
                <Select
                  id="imp-est"
                  name="establishmentId"
                  defaultValue={scope.selection === "all" ? scope.establishments[0]!.id : scope.selection}
                >
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="imp-team">Équipe par défaut</Label>
                <Input id="imp-team" name="team" placeholder="Salle" maxLength={40} />
              </div>
            </div>
          </SetupImportForm>
        </Card>
      )}
      <p className="mt-4 text-xs text-muted">
        Un salarié isolé se crée aussi depuis{" "}
        <Link className="underline" href="/equipe/nouveau">
          Équipe › Nouveau salarié
        </Link>
        .
      </p>
    </>
  );
}
