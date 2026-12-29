import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { MaintenanceError, equipmentSheet } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { equipmentInvoices, seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { partnerRetiredOn } from "@/lib/services/compliance/maintenance-contacts";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { otherEquipment } from "@/lib/services/compliance/maintenance-visite";
import { Alert } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../../scope-data";
import { AdminShell, linkButton } from "../../admin-shell";
import { InterventionsCard, InvoicesCard, IssuesCard, RetiredNotice, ServiceCard } from "./parties";

export const metadata: Metadata = { title: "Administratif · Fiche d'un équipement" };
/** Fiche d'un équipement (audit 360°, chantier 06, tour 3) : prochain entretien, dépanneur à appeler, pannes, interventions, factures. */
export default async function EquipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const { id } = await params;
  // « Noter » depuis l'accueil : le formulaire est déjà ouvert.
  const noting = (await searchParams).noter === "1";
  const sheet = await equipmentSheet(s.ctx, id).catch((e) => {
    if (e instanceof MaintenanceError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const e = sheet.equipment;
  const costs = seesRepairCosts(s.ctx);
  const retired = e.archivedAt;
  const manage = hasPermission(s.ctx, "maintenance.manage") && !retired;
  // Un frigo suivi en température se retire dans HACCP, avec ses relevés et sa sonde.
  const canRetire = hasPermission(s.ctx, "haccp.manage") && (!!retired || !e.tempTracked);
  const menu = hasPermission(s.ctx, "compliance.view");
  const [scope, issues, invoices, others, visit, partnerGone] = await Promise.all([
    loadScope(s.ctx, { e: e.establishmentId }, { allowAll: false }),
    listIssues(s.ctx, e.establishmentId, { equipmentId: e.id }),
    costs ? equipmentInvoices(s.ctx, e.id) : [],
    manage ? otherEquipment(s.ctx, e.establishmentId, e.id) : [],
    retired ? null : plannedVisits(s.ctx.organizationId, "equipment", [e.id]).then((m) => m.get(e.id) ?? null),
    retired ? null : partnerRetiredOn(s.ctx, e),
  ]);
  const q = `?e=${e.establishmentId}`;
  const today = todayParis();
  return (
    <>
      <RestaurantFiche id={e.establishmentId} />
      {!menu && (
        // L'équipe n'a pas le menu Administratif, donc pas de fil d'Ariane.
        <Link
          href={`/administratif/pannes${q}`}
          className="mb-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          ‹ Pannes et entretien
        </Link>
      )}
      <AdminShell
        path="/administratif/pannes"
        detail
        title={e.name}
        description={[e.location, e.brand, e.model].filter(Boolean).join(" · ") || "Fiche de l'équipement"}
        est={{ id: e.establishmentId }}
        ests={scope.establishments}
        menu={menu}
        actions={
          hasPermission(s.ctx, "maintenance.report") &&
          !retired && (
            <Link href={`/maintenance/panne${q}&eq=${e.id}`} className={linkButton()}>
              <Wrench className="h-4 w-4" aria-hidden />
              Signaler une panne
            </Link>
          )
        }
      >
        {retired && <RetiredNotice id={e.id} retired={retired} canRetire={canRetire} />}
        {costs && !retired && sheet.verdict?.replace && (
          <div className="mb-4">
            <Alert
              tone="warning"
              title={`Les frais des 12 derniers mois atteignent ${sheet.verdict.ratioPct.toLocaleString("fr-FR")} % du prix d'achat : pensez au remplacement.`}
            />
          </div>
        )}
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-5">
            <ServiceCard
              sheet={sheet}
              visit={visit}
              partnerGone={partnerGone}
              today={today}
              costs={costs}
              manage={manage}
              canRetire={canRetire}
            />

            {issues.length > 0 && <IssuesCard issues={issues} />}
          </div>
          <div className="min-w-0 space-y-5">
            <InterventionsCard
              sheet={sheet}
              issues={issues}
              others={others}
              today={today}
              costs={costs}
              manage={manage}
              noting={noting}
              registers={hasPermission(s.ctx, "compliance.manage")}
            />

            {costs && <InvoicesCard id={e.id} invoices={invoices} today={today} manage={manage} />}
          </div>
        </div>
      </AdminShell>
    </>
  );
}
