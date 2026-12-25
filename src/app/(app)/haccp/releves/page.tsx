import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { listSensors } from "@/lib/services/haccp/haccp-sensors";
import { formatRange, formatTemperature } from "@/lib/haccp/rules";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { RoundForm } from "../round-form";

export const metadata: Metadata = { title: "Relevés de température" };

export default async function RoundPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.record");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const [rows, sensors] = est ? await Promise.all([todayRound(s.ctx, est.id), listSensors(s.ctx, est.id)]) : [[], []];
  // Sonde active reliée à l'équipement : le relevé se fait tout seul (choix « Sonde connectée » par défaut), la saisie à la main reste possible.
  const sensorOf = new Map(sensors.filter((x) => !x.sensor.archivedAt).map((x) => [x.sensor.equipmentId, x]));
  return (
    <div className="max-w-xl md:max-w-none">
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Relevés de température"
        description="Pour chaque équipement, choisissez « Sonde connectée » (relevé automatique) ou « Manuel » : lisez le thermomètre et saisissez la valeur. L'heure et votre nom sont enregistrés automatiquement. Laissez vide un équipement non relevé."
        actions={
          <EstablishmentPicker action="/haccp/releves" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !rows.length ? (
        <EmptyState
          title="Aucun équipement à relever"
          action={
            hasPermission(s.ctx, "haccp.manage") ? (
              <Link href={`/haccp/equipements?e=${est.id}`} className="text-sm text-accent hover:underline">
                Ajouter les équipements
              </Link>
            ) : undefined
          }
        >
          {hasPermission(s.ctx, "haccp.manage")
            ? "Ajoutez vos frigos et congélateurs : chacun arrive ensuite dans la tournée des relevés."
            : "Demandez à votre responsable d'ajouter les frigos et congélateurs dans ALTAIR."}
        </EmptyState>
      ) : (
        <RoundForm
          establishmentId={est.id}
          rows={rows.map((r) => ({
            id: r.equipment.id,
            name: r.equipment.name,
            location: r.equipment.location,
            min: r.equipment.tempMin,
            max: r.equipment.tempMax,
            range: formatRange(r.equipment.tempMin, r.equipment.tempMax),
            todayCount: r.todayCount,
            expected: r.expected,
            last: r.last
              ? `${formatTemperature(r.last.temperature)} le ${fmtDateTime(r.last.readAt)} par ${r.last.by}`
              : null,
            lastConform: r.last?.conform ?? null,
            sensor: (() => {
              const x = sensorOf.get(r.equipment.id);
              if (!x) return null;
              return {
                name: x.sensor.name,
                silent: x.silent,
                conform: x.lastConform,
                temperature: x.sensor.lastTemperature === null ? null : formatTemperature(x.sensor.lastTemperature),
                at: x.sensor.lastSeenAt ? fmtDateTime(new Date(x.sensor.lastSeenAt)) : null,
              };
            })(),
          }))}
          canManage={hasPermission(s.ctx, "haccp.manage")}
        />
      )}
    </div>
  );
}
