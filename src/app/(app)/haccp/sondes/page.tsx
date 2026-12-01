import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { listEquipment } from "@/lib/services/haccp";
import { listSensors } from "@/lib/services/haccp-sensors";
import { SENSOR_SILENT_MINUTES } from "@/lib/haccp/automation";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveSensorAction, createSensorAction, rotateSensorAction, simulateSensorAction } from "../auto-actions";
import { EstablishmentPicker, fmtDateTime } from "../ui";

export const metadata: Metadata = { title: "Sondes de température" };

export default async function SensorsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx.role, "haccp.manage");
  const [sensors, equipment, org] = est ? await Promise.all([
    listSensors(s.ctx, est.id), listEquipment(s.ctx, [est.id]),
    db.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, s.ctx.organizationId)).then((r) => r[0]),
  ]) : [[], [], undefined];
  const tracked = equipment.filter((e) => e.tempTracked);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Sondes de température"
        description="Une sonde connectée transmet elle-même la température d'un frigo ou d'un congélateur : chaque mesure devient un relevé HACCP signé par la sonde, et une mesure hors plage ouvre automatiquement une action corrective. Les relevés à la main restent possibles à tout moment."
        actions={<EstablishmentPicker action="/haccp/sondes" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          <Alert tone="info" title="Connecteur prêt, aucun fabricant vérifié">
            ALTAIR reçoit les mesures sur une adresse sécurisée (une requête HTTPS par mesure, avec le jeton de la sonde). Il faut une sonde ou une passerelle capable d&apos;envoyer ce type de requête : à vérifier sur la documentation du fabricant avant tout achat. Une sonde muette depuis plus de {SENSOR_SILENT_MINUTES / 60} h ouvre une action corrective.
          </Alert>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card className="xl:self-start">
              <CardTitle hint={est.name}>{sensors.filter((x) => !x.sensor.archivedAt).length} sonde(s) active(s)</CardTitle>
              {!sensors.length ? <EmptyState title="Aucune sonde">Sans sonde, l&apos;équipe fait les relevés sur téléphone (HACCP › Aujourd&apos;hui).</EmptyState> : (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead><tr><th>Sonde</th><th>Équipement</th><th>Dernière mesure</th><th>État</th>{canManage && <th></th>}</tr></thead>
                    <tbody>
                      {sensors.map(({ sensor: x, equipmentName, range, silent, lastConform }) => (
                        <tr key={x.id} className={x.archivedAt ? "opacity-50" : undefined}>
                          <td className="font-medium">{x.name}<p className="text-[11px] font-normal text-muted">jeton …{x.tokenHint} · 1 relevé conforme gardé / {x.keepEveryMinutes} min</p></td>
                          <td className="text-sm">{equipmentName}<p className="text-[11px] text-muted">{range}</p></td>
                          <td className="text-sm">{x.lastSeenAt ? <>{x.lastTemperature?.replace(".", ",")} °C<p className="text-[11px] text-muted">{fmtDateTime(new Date(x.lastSeenAt))}</p></> : <span className="text-muted">jamais reçue</span>}</td>
                          <td>{x.archivedAt ? <Badge>archivée</Badge> : silent ? <Badge tone="danger">muette</Badge> : lastConform === false ? <Badge tone="danger">hors plage</Badge> : <Badge tone="success">active</Badge>}</td>
                          {canManage && (
                            <td className="space-y-2 text-right">
                              {!x.archivedAt && org?.isDemo && (
                                <ActionForm action={simulateSensorAction} hidden={{ id: x.id }} submit="Envoyer une mesure de démonstration" buttonClass="h-8 rounded-[10px] border border-border bg-surface px-2 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">
                                  <Input name="temperature" aria-label="Température de démonstration" placeholder="ex. 3,5" className="h-8 w-24 text-xs" />
                                </ActionForm>
                              )}
                              {!x.archivedAt && <ActionForm action={rotateSensorAction} hidden={{ id: x.id }} submit="Nouveau jeton" confirm="L'ancien jeton cessera de fonctionner. Continuer ?" buttonClass="h-8 rounded-[10px] border border-border bg-surface px-2 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />}
                              <ActionForm action={archiveSensorAction} hidden={{ id: x.id, archived: x.archivedAt ? "0" : "1" }} submit={x.archivedAt ? "Réactiver" : "Archiver"} buttonClass="h-8 rounded-[10px] px-2 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg" />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            {canManage && (
              <Card className="xl:self-start">
                <CardTitle>Ajouter une sonde</CardTitle>
                {!tracked.length ? <EmptyState title="Aucun équipement suivi">Ajoutez d&apos;abord vos frigos et congélateurs dans HACCP › Équipements.</EmptyState> : (
                  <ActionForm action={createSensorAction} submit="Créer la sonde et son jeton" reset>
                    <div><Label htmlFor="sn-eq" required>Équipement surveillé</Label>
                      <Select id="sn-eq" name="equipmentId" required>{tracked.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
                    <div><Label htmlFor="sn-name" required>Nom de la sonde</Label><Input id="sn-name" name="name" required maxLength={80} placeholder="Ex. Sonde frigo 1" /></div>
                    <div><Label htmlFor="sn-keep">Garder un relevé conforme toutes les (minutes)</Label><Input id="sn-keep" name="keepEveryMinutes" inputMode="numeric" defaultValue="15" /></div>
                    <p className="text-[11px] text-muted">Toute mesure hors plage est toujours gardée. Adresse à donner à la passerelle : <code>/api/haccp/sondes</code> (POST, JSON {"{ \"temperature\": \"3.4\" }"}).</p>
                  </ActionForm>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}
