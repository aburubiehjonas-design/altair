import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayRound } from "@/lib/services/haccp";
import { formatRange, formatTemperature } from "@/lib/haccp/rules";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker, fmtDateTime } from "../ui";
import { RoundForm } from "../round-form";

export const metadata: Metadata = { title: "Relevés de température" };

export default async function RoundPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.record");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const rows = est ? await todayRound(s.ctx, est.id) : [];
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader eyebrow="ALTAIR HACCP" title="Relevés de température"
        description="Lisez le thermomètre de chaque équipement et saisissez la valeur. L'heure et votre nom sont enregistrés automatiquement. Laissez vide un équipement non relevé."
        actions={<EstablishmentPicker action="/haccp/releves" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : !rows.length ? (
        <EmptyState title="Aucun équipement à relever"
          action={hasPermission(s.ctx.role, "haccp.manage") ? <Link href={`/haccp/equipements?e=${est.id}`} className="text-sm text-accent hover:underline">Ajouter les équipements</Link> : undefined}>
          Demandez à votre responsable d&apos;ajouter les frigos et congélateurs dans ALTAIR.
        </EmptyState>
      ) : (
        <RoundForm establishmentId={est.id} rows={rows.map((r) => ({
          id: r.equipment.id, name: r.equipment.name, location: r.equipment.location, min: r.equipment.tempMin, max: r.equipment.tempMax,
          range: formatRange(r.equipment.tempMin, r.equipment.tempMax), todayCount: r.todayCount, expected: r.expected,
          last: r.last ? `${formatTemperature(r.last.temperature)} le ${fmtDateTime(r.last.readAt)} par ${r.last.by}` : null, lastConform: r.last?.conform ?? null,
        }))} />
      )}
    </div>
  );
}
