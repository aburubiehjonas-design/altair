import { PhoneMore } from "@/components/ui/phone-more";
import { cn } from "@/components/ui/cn";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Alertes, Chiffres } from "./etat";
import { CartePassage } from "./passage";
import { NoterPassage } from "./noter";
import { CarteContrat } from "./contrat";

export const metadata: Metadata = { title: "Nuisibles" };

export default async function PestPage({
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
  const o = est ? await pestOverview(s.ctx, est.id) : null;
  const c = o?.contract ?? null;
  // Venu de l'accueil pour faire signer un passage (C01-366) : la liste se déplie s'il est plus bas.
  const vise = typeof sp.passage === "string" ? (o?.visits.findIndex((v) => v.id === sp.passage) ?? -1) : -1;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Nuisibles"
        description="Le contrat de votre prestataire (numéro Certibiocide, passages prévus, plan des pièges) et chacun de ses passages, avec le bon que le technicien signe sur un lien. S'il trouve une activité, les responsables sont prévenus. Tout est repris dans le dossier HACCP."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/nuisibles"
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
            <h2 className="pt-2 text-body font-semibold text-fg">Registre des passages (24&nbsp;mois)</h2>
            {!o.visits.length ? (
              <EmptyState title="Aucun passage enregistré">
                Notez le prochain passage du technicien avec le formulaire.
              </EmptyState>
            ) : (
              // C01-282 : deux ans de passages au même endroit ; dix, puis un bouton. Tout sort à l'impression.
              <PhoneMore count={o.visits.length} step={10} partout ouvert={vise >= 10}>
                <ul className="space-y-4">
                  {o.visits.map((v) => (
                    <li key={v.id} id={`passage-${v.id}`} className="scroll-mt-20">
                      <CartePassage v={v} canRecord={canRecord} canManage={canManage} />
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </div>
          <div className="space-y-4 xl:self-start">
            {canRecord && <NoterPassage establishmentId={est.id} />}
            <CarteContrat o={o} c={c} establishmentId={est.id} canManage={canManage} />
          </div>
        </div>
      )}
    </>
  );
}
