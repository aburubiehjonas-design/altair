import { byNaturalName } from "@/lib/maintenance/choice";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { STILL_BROKEN_DAYS, canSayStillBroken } from "@/lib/services/compliance/maintenance-suivi";
import { ISSUE_SEVERITIES } from "@/lib/ops/rules";
import { PREMISES, PREMISES_NAME, isPremises } from "@/lib/maintenance/rules";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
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
  const repairedSince = new Date(new Date().getTime() - STILL_BROKEN_DAYS * 86_400_000);
  const [reg, issues] = est
    ? await Promise.all([
        equipmentRegister(s.ctx, est.id),
        listIssues(s.ctx, est.id, { openOnly: true, repairedSince }),
      ])
    : [[], []];
  // Réparée depuis peu et revenue : elle se rouvre, avec son histoire, au lieu d'être signalée à neuf (C06-273). Les locaux
  // réunissent tout : une ampoule changée n'a rien à voir avec une fuite.
  const known = issues.filter(
    (i) => i.status !== "resolu" || (canSayStillBroken(i) && !isPremises({ name: i.equipmentName, kind: "autre" })),
  );
  const canAdd = hasPermission(s.ctx, "maintenance.manage") && hasPermission(s.ctx, "haccp.manage");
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
        description="Choisissez l'équipement ou les locaux, la gravité, et ajoutez une photo si besoin. La direction reçoit une notification."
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
      ) : (
        <Card className="max-w-5xl min-w-0">
          {!reg.length && (
            <p className="mb-4 text-sm text-muted">
              {canAdd ? (
                <Link href={`/administratif/pannes?e=${est.id}`} className="text-accent hover:underline">
                  Ajoutez vos équipements
                </Link>
              ) : (
                "Demandez à la direction d'ajouter les équipements"
              )}{" "}
              pour signaler un four, une hotte ou un frigo.
            </p>
          )}
          <IssueForm
            key={est.id}
            establishmentId={est.id}
            equipment={[
              // En tête : après trente équipements, personne n'irait le chercher.
              {
                id: reg.find((r) => isPremises(r.equipment))?.equipment.id ?? PREMISES,
                name: PREMISES_NAME,
                location: null,
              },
              ...reg
                .filter((r) => !isPremises(r.equipment))
                // « Frigo 2 » avant « Frigo 10 », sans toucher à l'ordre choisi dans HACCP.
                .sort((a, b) => a.equipment.position - b.equipment.position || byNaturalName(a.equipment, b.equipment))
                .map((r) => ({ id: r.equipment.id, name: r.equipment.name, location: r.equipment.location })),
            ]}
            known={known.map((i) => ({
              id: i.id,
              equipmentId: i.equipmentId,
              title: i.title,
              repaired: i.resolvedAt && todayParis(i.resolvedAt).split("-").reverse().join("/"),
              reported: todayParis(i.reportedAt).split("-").reverse().join("/"),
            }))}
            severities={ISSUE_SEVERITIES}
            selected={typeof sp.eq === "string" ? sp.eq : undefined}
            subject={typeof sp.quoi === "string" ? sp.quoi.slice(0, 160) : undefined}
          />
        </Card>
      )}
    </>
  );
}
