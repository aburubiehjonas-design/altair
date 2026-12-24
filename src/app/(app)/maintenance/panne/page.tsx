import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { ISSUE_SEVERITIES } from "@/lib/ops/rules";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { IssueForm } from "../forms";

export const metadata: Metadata = { title: "Signaler une panne" };

export default async function ReportIssuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("maintenance.report");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const reg = est ? await equipmentRegister(s.ctx, est.id) : [];
  const canManage = hasPermission(s.ctx, "maintenance.manage");
  return (
    <>
      {!hasPermission(s.ctx, "compliance.view") && (
        // L'équipe n'a pas le menu Administratif, donc pas de fil d'Ariane.
        <Link
          href={`/administratif/pannes?e=${est?.id ?? ""}`}
          className="mb-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          ‹ Pannes et entretien
        </Link>
      )}
      <PageHeader
        title="Signaler une panne"
        description="Choisissez l'équipement, la gravité, et ajoutez une photo si besoin. La direction reçoit une notification."
        actions={
          <EstablishmentPicker
            action="/maintenance/panne"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !reg.length ? (
        <EmptyState
          title="Aucun équipement"
          action={
            canManage ? (
              <Link href={`/haccp/equipements?e=${est.id}`} className="text-sm text-accent hover:underline">
                Ajouter les équipements
              </Link>
            ) : undefined
          }
        >
          Demandez à la direction d&apos;ajouter les équipements de l&apos;établissement.
        </EmptyState>
      ) : (
        <Card className="max-w-xl min-w-0">
          <IssueForm
            equipment={reg.map((r) => ({ id: r.equipment.id, name: r.equipment.name, location: r.equipment.location }))}
            severities={ISSUE_SEVERITIES}
            selected={typeof sp.eq === "string" ? sp.eq : undefined}
          />
        </Card>
      )}
    </>
  );
}
