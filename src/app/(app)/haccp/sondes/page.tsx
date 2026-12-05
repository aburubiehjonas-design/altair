import type { Metadata } from "next";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { listEquipment } from "@/lib/services/haccp";
import { listExcursions, listGateways, listSensors, sensorDataGaps } from "@/lib/services/haccp-sensors";
import { LOW_BATTERY_PCT, SENSOR_VENDORS, formatDuration, vendorLabel } from "@/lib/haccp/sensor-vendors";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import {
  archiveGatewayAction, archiveSensorAction, createGatewayAction, createSensorAction, excursionMaintenanceAction, rotateSensorAction, sensorSettingsAction, simulateSensorAction,
} from "../auto-actions";
import { EstablishmentPicker, fmtDateTime } from "../ui";

export const metadata: Metadata = { title: "Sondes de température" };

const small = "h-8 rounded-[10px] border border-border bg-surface px-2 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const ghost = "h-8 rounded-[10px] px-2 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg";
const fr = (t: string) => t.replace(".", ",");

export default async function SensorsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx.role, "haccp.manage");
  const canRecord = hasPermission(s.ctx.role, "haccp.record") && hasPermission(s.ctx.role, "maintenance.report");
  const now = new Date();
  const [sensors, equipment, gateways, excursions, gaps, org] = est ? await Promise.all([
    listSensors(s.ctx, est.id, now), listEquipment(s.ctx, [est.id]), listGateways(s.ctx, est.id),
    listExcursions(s.ctx, est.id, { from: new Date(now.getTime() - 30 * 86_400_000), limit: 30 }, now), sensorDataGaps(s.ctx, est.id, now),
    db.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, s.ctx.organizationId)).then((r) => r[0]),
  ]) : [[], [], [], [], [], undefined];
  const tracked = equipment.filter((e) => e.tempTracked && !e.archivedAt);
  const activeGateways = gateways.filter((g) => !g.archivedAt);
  const ongoing = excursions.filter((x) => x.ongoing);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Sondes de température"
        description="Relevés automatiques, alertes et dépassements. Les relevés à la main restent possibles à tout moment."
        actions={<EstablishmentPicker action="/haccp/sondes" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          {ongoing.length > 0 && (
            <Card className="border-danger/40" data-ongoing>
              <CardTitle>{ongoing.length} dépassement(s) en cours</CardTitle>
              <ul className="divide-y divide-border text-sm">{ongoing.map((x) => (
                <li key={x.x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><span className="font-semibold">{x.equipmentName}</span> · pic {fr(x.x.peakTemperature)} °C · depuis {formatDuration(x.minutes)}{!x.x.alertedAt && <span className="text-muted"> · délai de tolérance en cours</span>}</span>
                  {x.x.correctiveActionId && <Link href="/haccp/actions-correctives" className="text-xs font-semibold text-accent hover:underline">Action corrective</Link>}
                </li>
              ))}</ul>
            </Card>
          )}

          <Card>
            <CardTitle hint={est.name}>{sensors.filter((x) => !x.sensor.archivedAt).length} sonde(s) active(s)</CardTitle>
            {!sensors.length ? <EmptyState title="Aucune sonde">Sans sonde, l&apos;équipe fait les relevés sur téléphone (HACCP › Aujourd&apos;hui).</EmptyState> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Sonde</th><th>Équipement</th><th>Dernière mesure</th><th>Pile · réseau</th><th>État</th>{canManage && <th></th>}</tr></thead>
                  <tbody>
                    {sensors.map(({ sensor: x, equipmentName, range, silent, lastConform, lowBattery, gatewayName, vendor }) => (
                      <tr key={x.id} className={x.archivedAt ? "opacity-50" : undefined}>
                        <td className="font-medium">{x.name}
                          <p className="text-[11px] font-normal text-muted">{gatewayName ? `${vendorLabel(vendor ?? "")} · ${x.externalId}` : `jeton …${x.tokenHint}`}</p>
                          <p className="text-[11px] font-normal text-muted">alerte après {x.alertAfterMinutes ? `${x.alertAfterMinutes} min` : "la 1re mesure"} hors plage · muette après {formatDuration(x.silentAfterMinutes)}</p></td>
                        <td className="text-sm">{equipmentName}<p className="text-[11px] text-muted">{range}</p></td>
                        <td className="text-sm">{x.lastSeenAt ? <>{x.lastTemperature ? `${fr(x.lastTemperature)} °C` : "—"}<p className="text-[11px] text-muted">{fmtDateTime(new Date(x.lastSeenAt))}</p></> : <span className="text-muted">jamais reçue</span>}</td>
                        <td className="text-sm">{x.batteryPct === null ? <span className="text-muted" title="Le capteur ne transmet pas sa pile">pile non transmise</span> : <span className={lowBattery ? "font-semibold text-danger" : undefined}>{x.batteryPct} %</span>}
                          {x.signalPct !== null && <p className="text-[11px] text-muted">réseau {x.signalPct} %</p>}</td>
                        <td>{x.archivedAt ? <Badge>archivée</Badge> : silent ? <Badge tone="danger">muette</Badge> : lastConform === false ? <Badge tone="danger">hors plage</Badge> : lowBattery ? <Badge tone="warning">pile faible</Badge> : <Badge tone="success">active</Badge>}</td>
                        {canManage && (
                          <td className="space-y-2 text-right">
                            {!x.archivedAt && (
                              <details className="text-left">
                                <summary className="cursor-pointer text-xs font-semibold text-muted hover:text-fg">Réglages</summary>
                                <ActionForm action={sensorSettingsAction} hidden={{ id: x.id }} submit="Enregistrer" buttonClass={small}>
                                  <div><Label htmlFor={`a-${x.id}`}>Alerte après (min hors plage)</Label><Input id={`a-${x.id}`} name="alertAfterMinutes" inputMode="numeric" defaultValue={String(x.alertAfterMinutes)} className="h-8 text-xs" /></div>
                                  <div><Label htmlFor={`k-${x.id}`}>1 relevé conforme gardé toutes les (min)</Label><Input id={`k-${x.id}`} name="keepEveryMinutes" inputMode="numeric" defaultValue={String(x.keepEveryMinutes)} className="h-8 text-xs" /></div>
                                  <div><Label htmlFor={`m-${x.id}`}>Muette après (min sans mesure)</Label><Input id={`m-${x.id}`} name="silentAfterMinutes" inputMode="numeric" defaultValue={String(x.silentAfterMinutes)} className="h-8 text-xs" /></div>
                                </ActionForm>
                              </details>
                            )}
                            {!x.archivedAt && org?.isDemo && (
                              <ActionForm action={simulateSensorAction} hidden={{ id: x.id }} submit="Envoyer une mesure de démonstration" buttonClass={small}>
                                <Input name="temperature" aria-label="Température de démonstration" placeholder="ex. 3,5" className="h-8 w-24 text-xs" />
                              </ActionForm>
                            )}
                            {!x.archivedAt && !x.gatewayId && <ActionForm action={rotateSensorAction} hidden={{ id: x.id }} submit="Nouveau jeton" confirm="L'ancien jeton cessera de fonctionner. Continuer ?" buttonClass={small} />}
                            <ActionForm action={archiveSensorAction} hidden={{ id: x.id, archived: x.archivedAt ? "0" : "1" }} submit={x.archivedAt ? "Réactiver" : "Archiver"} buttonClass={ghost} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {sensors.some((x) => x.lowBattery) && <p className="mt-3 text-xs text-muted">Pile faible : {LOW_BATTERY_PCT} % ou moins, selon la valeur transmise par le capteur.</p>}
          </Card>

          <Card data-excursions>
            <CardTitle hint="30 derniers jours">Dépassements de température</CardTitle>
            {!excursions.length ? <p className="text-sm text-muted">Aucun dépassement relevé par les sondes.</p> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Début</th><th>Équipement</th><th className="!text-right">Durée</th><th className="!text-right">Pic</th><th>Action corrective</th><th>Maintenance</th></tr></thead>
                  <tbody>{excursions.map((x) => (
                    <tr key={x.x.id}>
                      <td className="whitespace-nowrap text-sm">{fmtDateTime(new Date(x.x.startedAt))}</td>
                      <td className="text-sm">{x.equipmentName}<p className="text-[11px] text-muted">{x.sensorName}</p></td>
                      <td className="num text-right text-sm">{formatDuration(x.minutes)}{x.ongoing && <p className="text-[11px] font-semibold text-danger">en cours</p>}</td>
                      <td className="num text-right text-sm">{fr(x.x.peakTemperature)} °C</td>
                      <td className="text-sm">{!x.x.correctiveActionId ? <span className="text-muted">{x.x.alertedAt ? "—" : "aucune (sous le délai de tolérance)"}</span>
                        : x.caClosedAt ? <span title={x.caAction ?? undefined}>close{x.caClosedBy ? ` par ${x.caClosedBy}` : ""}</span> : <Badge tone="warning">à traiter</Badge>}</td>
                      <td className="text-sm">{x.x.maintenanceIssueId ? <Link href={`/maintenance/pannes/${x.x.maintenanceIssueId}`} className="text-accent hover:underline">Panne {x.issueStatus === "resolu" ? "résolue" : "ouverte"}</Link>
                        : canRecord ? <ActionForm action={excursionMaintenanceAction} hidden={{ id: x.x.id }} submit="Déclarer une panne" confirm="Créer une panne bloquante sur cet équipement ?" buttonClass={small} /> : <span className="text-muted">—</span>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Card>

          {gaps.length > 0 && (
            <Card data-gaps>
              <CardTitle hint="7 derniers jours">Données manquantes</CardTitle>
              <ul className="space-y-1 text-sm">{gaps.flatMap((g) => g.gaps.map((x, i) => (
                <li key={`${g.sensorId}-${i}`}><span className="font-medium">{g.name}</span> : aucune mesure du {fmtDateTime(x.from)} {x.to ? `au ${fmtDateTime(x.to)}` : "à maintenant"} ({formatDuration(x.minutes)})</li>
              )))}</ul>
              <p className="mt-2 text-xs text-muted">Une mesure manquante n&apos;est jamais reconstituée. Pendant ces périodes, seuls les relevés faits à la main font foi.</p>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card className="xl:self-start" data-gateways>
              <CardTitle>Passerelles des fabricants</CardTitle>
              {!gateways.length ? <p className="text-sm text-muted">Aucune passerelle. Une passerelle reçoit les mesures de tous les capteurs d&apos;un fabricant.</p> : (
                <ul className="divide-y divide-border text-sm">{gateways.map((g) => (
                  <li key={g.id} className={`space-y-2 py-3 ${g.archivedAt ? "opacity-50" : ""}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span><span className="font-semibold">{g.name}</span> · {vendorLabel(g.vendor)} · jeton …{g.tokenHint}
                        <span className="block text-[11px] text-muted">{g.lastSeenAt ? `dernier message ${fmtDateTime(new Date(g.lastSeenAt))}` : "aucun message reçu"}</span></span>
                      {canManage && <ActionForm action={archiveGatewayAction} hidden={{ id: g.id, archived: g.archivedAt ? "0" : "1" }} submit={g.archivedAt ? "Réactiver" : "Archiver"} buttonClass={ghost} />}
                    </div>
                    {!g.archivedAt && g.unknownDevices.length > 0 && (
                      <div className="rounded-[10px] bg-surface-2 p-3">
                        <p className="text-xs font-semibold">Capteurs détectés, à rattacher</p>
                        {g.unknownDevices.map((d) => (
                          <div key={d.externalId} className="mt-2">
                            <p className="text-xs">{d.externalId}{d.temperature ? ` · ${fr(d.temperature)} °C` : ""} · {fmtDateTime(new Date(d.lastSeenAt))}</p>
                            {canManage && tracked.length > 0 && (
                              <ActionForm action={createSensorAction} hidden={{ gatewayId: g.id, externalId: d.externalId }} submit="Rattacher" buttonClass={small}>
                                <Select name="equipmentId" aria-label="Équipement" className="h-8 text-xs">{tracked.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
                                <Input name="name" aria-label="Nom de la sonde" defaultValue={`Sonde ${d.externalId.slice(-6)}`} className="h-8 text-xs" />
                              </ActionForm>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                ))}</ul>
              )}
              {canManage && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-semibold text-accent">Ajouter une passerelle</summary>
                  <ActionForm action={createGatewayAction} hidden={{ establishmentId: est.id }} submit="Créer la passerelle" reset>
                    <div><Label htmlFor="gw-v" required>Fabricant</Label>
                      <Select id="gw-v" name="vendor" required>{SENSOR_VENDORS.map((v) => <option key={v.code} value={v.code}>{v.label} ({v.transport})</option>)}</Select></div>
                    <div><Label htmlFor="gw-n" required>Nom</Label><Input id="gw-n" name="name" required maxLength={80} placeholder="Ex. Capteurs cuisine" /></div>
                    <ul className="space-y-1 text-[11px] text-muted">{SENSOR_VENDORS.map((v) => <li key={v.code}><span className="font-semibold">{v.label} :</span> {v.hint}</li>)}</ul>
                  </ActionForm>
                </details>
              )}
            </Card>

            {canManage && (
              <Card className="xl:self-start">
                <CardTitle>Ajouter une sonde (jeton propre)</CardTitle>
                {!tracked.length ? <EmptyState title="Aucun équipement suivi">Ajoutez d&apos;abord vos frigos et congélateurs dans HACCP › Équipements.</EmptyState> : (
                  <ActionForm action={createSensorAction} submit="Créer la sonde et son jeton" reset>
                    <div><Label htmlFor="sn-eq" required>Équipement surveillé</Label>
                      <Select id="sn-eq" name="equipmentId" required>{tracked.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
                    <div><Label htmlFor="sn-name" required>Nom de la sonde</Label><Input id="sn-name" name="name" required maxLength={80} placeholder="Ex. Sonde frigo 1" /></div>
                    <div className="grid grid-cols-3 gap-2">
                      <div><Label htmlFor="sn-alert">Alerte après (min)</Label><Input id="sn-alert" name="alertAfterMinutes" inputMode="numeric" defaultValue="0" /></div>
                      <div><Label htmlFor="sn-keep">Relevé gardé / (min)</Label><Input id="sn-keep" name="keepEveryMinutes" inputMode="numeric" defaultValue="15" /></div>
                      <div><Label htmlFor="sn-silent">Muette après (min)</Label><Input id="sn-silent" name="silentAfterMinutes" inputMode="numeric" defaultValue="120" /></div>
                    </div>
                    <p className="text-[11px] text-muted">Pour une sonde capable d&apos;appeler une adresse web : POST <code>/api/haccp/sondes</code>, en-tête Authorization: Bearer &lt;jeton&gt;, JSON {"{ \"temperature\": \"3.4\", \"battery\": 80 }"}.</p>
                  </ActionForm>
                )}
                {activeGateways.length > 0 && <p className="mt-3 text-[11px] text-muted">Capteur d&apos;un fabricant : il apparaît tout seul sous sa passerelle dès sa première mesure, il suffit de le rattacher.</p>}
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}
