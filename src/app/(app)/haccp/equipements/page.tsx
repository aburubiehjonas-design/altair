import { COLD_CONTENT_HINT } from "@/lib/haccp/rules";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/services/haccp";
import { EQUIPMENT_KINDS, equipmentKindLabel, formatRange } from "@/lib/haccp/rules";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveEquipmentAction } from "../actions";
import { EstablishmentPicker } from "../ui";
import { EquipmentForm } from "./equipment-form";

export const metadata: Metadata = { title: "Équipements HACCP" };

export default async function EquipmentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const list = est ? await listEquipment(s.ctx, [est.id], { includeArchived: true }) : [];
  const editId = typeof sp.edit === "string" ? sp.edit : null;
  const editing = editId ? list.find((e) => e.id === editId) : undefined;
  const v = (x: string | null) => (x ?? "").replace(/\.0$/, "").replace(".", ",");
  const k0 = EQUIPMENT_KINDS[0]!;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Équipements"
        description={`Frigos, chambres froides, congélateurs, vitrines et maintien au chaud, avec leur plage de température. Un équipement n'est jamais supprimé : archivez-le pour garder son historique. ${COLD_CONTENT_HINT}`}
        actions={<EstablishmentPicker action="/haccp/equipements" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
          <Card>
            <CardTitle hint={est.name}>{list.filter((e) => !e.archivedAt).length} équipement(s)</CardTitle>
            {!list.length ? <EmptyState title="Aucun équipement">Ajoutez vos frigos et congélateurs : ils apparaîtront dans la tournée des relevés.</EmptyState> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Équipement</th><th>Plage</th><th>Relevés / jour</th><th></th></tr></thead>
                  <tbody>
                    {list.map((e) => (
                      <tr key={e.id} className={e.archivedAt ? "opacity-50" : undefined}>
                        <td className="min-w-44 font-medium">{e.name}<p className="text-[11px] font-normal text-muted">{equipmentKindLabel(e.kind)}{e.location ? ` · ${e.location}` : ""}</p>{e.archivedAt && <Badge>archivé</Badge>}</td>
                        <td className="whitespace-nowrap text-sm">{e.tempTracked ? formatRange(e.tempMin, e.tempMax) : <span className="text-muted">non suivi</span>}</td>
                        <td className="num">{e.tempTracked ? e.readingsPerDay : "—"}</td>
                        <td className="text-right whitespace-nowrap">
                          {canManage && (
                            <span className="inline-flex items-center gap-1 text-xs">
                              {!e.archivedAt && <Link href={`/haccp/equipements?e=${est.id}&edit=${e.id}`} className="inline-flex h-8 items-center rounded-[10px] px-2.5 text-[13px] font-semibold text-accent hover:bg-accent-soft">Modifier</Link>}
                              <form action={archiveEquipmentAction}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="archived" value={e.archivedAt ? "0" : "1"} />
                                <button type="submit" className="inline-flex h-8 items-center rounded-[10px] px-2.5 text-[13px] font-semibold text-muted hover:bg-surface-2 hover:text-fg">{e.archivedAt ? "Réactiver" : "Archiver"}</button></form>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          {canManage && (
            <Card className="order-first xl:order-none xl:self-start">
              <CardTitle action={editing ? <Link href={`/haccp/equipements?e=${est.id}`} className="text-xs text-muted hover:text-fg">Annuler</Link> : undefined}>{editing ? `Modifier « ${editing.name} »` : "Ajouter un équipement"}</CardTitle>
              <EquipmentForm key={editing?.id ?? "new"} establishmentId={est.id} kinds={EQUIPMENT_KINDS}
                initial={editing ? { id: editing.id, name: editing.name, kind: editing.kind, location: editing.location ?? "", tempTracked: editing.tempTracked, tempMin: v(editing.tempMin), tempMax: v(editing.tempMax), readingsPerDay: editing.readingsPerDay }
                  : { name: "", kind: k0.code, location: "", tempTracked: true, tempMin: v(k0.min), tempMax: v(k0.max), readingsPerDay: 2 }} />
              <p className="mt-4 text-[11px] text-muted">Plages proposées d&apos;après l&apos;arrêté du 21 décembre 2009 : réfrigérateur 0 à 4 °C, congélateur ≤ −18 °C, maintien au chaud ≥ 63 °C. Adaptez-les à votre plan de maîtrise sanitaire.</p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
