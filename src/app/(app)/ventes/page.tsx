import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listImportBatches } from "@/lib/services/finance/sales";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { ImportForm } from "./import-form";
import { listImportProfiles } from "@/lib/services/finance/sales-import-profiles";
import { FormatsMemorises } from "./import-formats";
import { HistoriqueImports } from "./import-historique";
import { ModelesFichier } from "./import-modeles";

export const metadata: Metadata = { title: "Ventes" };

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const [batches, profiles] = await Promise.all([
    listImportBatches(s.ctx, scope.establishmentIds),
    listImportProfiles(s.ctx),
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const canImport = hasPermission(s.ctx, "sales.import");
  const canForgetProfile = canImport && (await coversAllEstablishments(s.ctx));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Import des ventes"
        description="Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données fiscales. Caisse reliée : les ventes arrivent toutes seules ; sinon, importez un fichier."
        actions={
          <span className="flex flex-wrap gap-2">
            <LienIci href="/ventes/caisse" className={buttonClass("primary", "sm")}>
              Caisse Cashpad
            </LienIci>
            <LienIci href="/ventes/historique" className={buttonClass("secondary", "sm")}>
              Historique mensuel
            </LienIci>
            <LienIci href="/ventes/analyse" className={buttonClass("secondary", "sm")}>
              Ventes détaillées
            </LienIci>
            <LienIci href="/ventes/tickets" className={buttonClass("secondary", "sm")}>
              Tickets
            </LienIci>
            <LienIci href="/ventes/reglages" className={buttonClass("secondary", "sm")}>
              Réglages (familles, services)
            </LienIci>
          </span>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardTitle hint="Déposez le fichier de votre caisse (Excel ou CSV) tel quel : vous associez les colonnes une seule fois. Les exports « Synthèse » de Cashpad vont dans l'historique mensuel. Une seule ligne fausse, et rien n'est importé : ALTAIR vous dit laquelle.">
            Nouvel import
          </CardTitle>
          {!scope.establishments.length ? (
            <EmptyState title="Aucun établissement accessible" />
          ) : canImport ? (
            <ImportForm
              establishments={scope.establishments}
              defaultEstablishment={scope.selection === "all" ? scope.establishments[0]!.id : scope.selection}
            />
          ) : (
            <Alert tone="info" title="Votre rôle permet la consultation mais pas l'import." />
          )}
        </Card>
        <ModelesFichier />
      </div>
      <FormatsMemorises profiles={profiles} canForgetProfile={canForgetProfile} />
      <HistoriqueImports batches={batches} estName={estName} canImport={canImport} />
    </>
  );
}
