import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { heure, readingSlots } from "@/lib/haccp/now";
import { plageImpossible } from "@/lib/haccp/plage-equipement";
import { DitEnregistre } from "@/components/haccp/dit-enregistre";
import { FormPending } from "@/components/ui/form-pending";
import { COLD_CONTENT_HINT } from "@/lib/haccp/rules";
import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { equipmentThresholdHistory, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import {
  EQUIPMENT_KINDS,
  RECEPTION_CATEGORIES,
  equipmentKindLabel,
  formatRange,
  receptionCategoryLabel,
} from "@/lib/haccp/rules";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { ActionForm } from "@/components/ui/action-form";
import { archiveEquipmentAction, deleteEquipmentAction } from "../actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { EquipmentForm } from "./equipment-form";
import { StarterEquipment } from "./starter-equipment";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Équipements HACCP" };

export default async function EquipmentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const all = est ? await listEquipment(s.ctx, [est.id], { includeArchived: true }) : [];
  // Les heures appliquées à chaque équipement se lisent ici aussi : « 2 » seul ne disait pas quand (C07-204).
  const heures = est ? (await getHaccpDaySettings(s.ctx, est.id)).readingTimes : [];
  const showArchived = sp.archives === "1";
  const archivedCount = all.filter((e) => e.archivedAt).length;
  const list = showArchived ? all : all.filter((e) => !e.archivedAt);
  const editId = typeof sp.edit === "string" ? sp.edit : null;
  const editing = editId ? all.find((e) => e.id === editId) : undefined;
  const history = editing ? await equipmentThresholdHistory(s.ctx, editing.id) : [];
  const foods = RECEPTION_CATEGORIES.filter((c) => c.max !== null && c.code !== "frais_global").map((c) => ({
    code: c.code,
    label: c.label,
  }));
  const v = (x: string | null) => (x ?? "").replace(/\.0$/, "").replace(".", ",");
  const k0 = EQUIPMENT_KINDS[0]!;
  // Tour 4 HACCP 100/100 (v0.785) : au téléphone, la liste d'abord et le formulaire d'ajout replié dessous ; il n'est
  // ouvert en premier que pour une modification. Appli HACCP, tour 86 : sur un compte neuf, il passait devant l'ajout « En un
  // clic », caché plus bas ; et il changeait de place au premier ajout, donc se refermait sans dire que c'était enregistré.
  const addFirst = Boolean(editing);
  // Écrit avant la liste quand il passe devant : posé après puis remonté, il poussait la liste sous le doigt (C11-121).
  const formulaire = est && canManage && (
    <FoldUnless open={addFirst}>
      <Card id="modifier" className={addFirst ? "xl:col-start-2 xl:row-start-1 xl:self-start" : "xl:self-start"}>
        <CardTitle
          action={
            editing ? (
              <Link href={`/haccp/equipements?e=${est.id}`} className="text-xs text-muted hover:text-fg">
                Annuler
              </Link>
            ) : undefined
          }
        >
          {editing ? `Modifier « ${editing.name} »` : "Ajouter un équipement"}
        </CardTitle>
        <EquipmentForm
          key={editing?.id ?? "new"}
          establishmentId={est.id}
          kinds={EQUIPMENT_KINDS}
          foods={foods}
          initial={
            editing
              ? {
                  id: editing.id,
                  name: editing.name,
                  kind: editing.kind,
                  location: editing.location ?? "",
                  tempTracked: editing.tempTracked,
                  tempMin: v(editing.tempMin),
                  tempMax: v(editing.tempMax),
                  readingsPerDay: editing.readingsPerDay,
                  foodCategory: editing.foodCategory ?? "",
                }
              : {
                  name: "",
                  kind: k0.code,
                  location: "",
                  tempTracked: true,
                  tempMin: v(k0.min),
                  tempMax: v(k0.max),
                  readingsPerDay: 2,
                  foodCategory: "",
                }
          }
        />
        <p className="mt-4 text-xs text-muted">
          Plages proposées = repères à adapter. L&apos;arrêté du 21 décembre 2009 fixe une température maximale par
          denrée, pas par appareil&nbsp;: réglez la plage sur la denrée la plus sensible stockée. Cellule&nbsp;: 63 →
          10&nbsp;°C en 2&nbsp;h, obligatoire en restauration collective, recommandé sinon.
        </p>
        {editing && history.length > 0 && (
          <div className="mt-4" data-testid="equipment-threshold-history">
            <p className="text-sm font-semibold">Changements de plage</p>
            <ul className="mt-1 space-y-1 text-xs text-muted">
              {history.map(({ change: h, by }) => (
                <li key={h.id}>
                  {h.createdAt.toLocaleString("fr-FR", {
                    timeZone: "Europe/Paris",
                    dateStyle: "short",
                    timeStyle: "short",
                  })}{" "}
                  · {formatRange(h.oldMin, h.oldMax)} → {formatRange(h.newMin, h.newMax)} · {h.reason} ({by})
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </FoldUnless>
  );
  return (
    <>
      {sp.fait === "1" && <DitEnregistre texte="Équipement modifié." />}
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Équipements"
        description={`Frigos, chambres froides, congélateurs, vitrines et maintien au chaud, avec leur plage de température. ${COLD_CONTENT_HINT}`}
        actions={
          <EstablishmentPicker
            action="/haccp/equipements"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
          {addFirst && formulaire}
          <Card>
            <CardTitle
              hint={est.name}
              action={
                archivedCount ? (
                  <Link
                    href={`/haccp/equipements?e=${est.id}${showArchived ? "" : "&archives=1"}`}
                    className="text-xs text-muted hover:text-fg"
                  >
                    {showArchived ? "Masquer les retirés" : `Retirés (${archivedCount})`}
                  </Link>
                ) : undefined
              }
            >
              {pluriel(all.filter((e) => !e.archivedAt).length, "équipement")}
            </CardTitle>
            {!list.length ? (
              canManage && !all.length ? (
                <StarterEquipment establishmentId={est.id} />
              ) : (
                <EmptyState title="Aucun équipement">
                  {canManage
                    ? "Ajoutez vos frigos et congélateurs : ils apparaîtront dans la tournée des relevés."
                    : "Demandez à votre responsable d'ajouter les frigos et congélateurs."}
                </EmptyState>
              )
            ) : (
              <div className="overflow-x-auto">
                <table data-cartes className={tableClass}>
                  <thead>
                    <tr>
                      <th>Équipement</th>
                      <th>Plage (repère)</th>
                      <th>Relevés / jour</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((e) => (
                      <tr
                        key={e.id}
                        id={`equipement-${e.id}`}
                        className={e.archivedAt ? "ligne-annulee scroll-mt-28" : "scroll-mt-28"}
                      >
                        <td className="min-w-44 wrap-anywhere font-medium">
                          {e.name}
                          <p className="text-xs font-normal text-muted">
                            {equipmentKindLabel(e.kind)}
                            {e.location ? ` · ${e.location}` : ""}
                            {e.foodCategory ? ` · ${receptionCategoryLabel(e.foodCategory)}` : ""}
                          </p>
                          {e.archivedAt && <Badge>Retiré</Badge>}
                        </td>
                        <td data-label="Plage (repère)" className="whitespace-nowrap text-sm">
                          {e.tempTracked ? (
                            <>
                              {formatRange(e.tempMin, e.tempMax)}
                              <span className="text-muted sm:hidden">
                                {" "}
                                · {pluriel(e.readingsPerDay, "relevé")} / jour
                              </span>
                              {!e.archivedAt && plageImpossible(e.kind, e.tempMin, e.tempMax) && (
                                <span
                                  className="block whitespace-normal text-xs font-semibold text-danger"
                                  data-plage-impossible
                                >
                                  À corriger : {plageImpossible(e.kind, e.tempMin, e.tempMax)}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted">non suivi</span>
                          )}
                        </td>
                        <td data-label="Relevés / jour" data-vide className="num">
                          {e.tempTracked ? (
                            <>
                              {e.readingsPerDay}
                              <span className="block text-xs text-muted" data-heures-releves>
                                {readingSlots(heures, e.readingsPerDay).map(heure).join(" · ")}
                              </span>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          {canManage && (
                            <span className="inline-flex items-start gap-1 text-xs max-sm:-ml-2.5">
                              {!e.archivedAt && (
                                <Link
                                  href={`/haccp/equipements?e=${est.id}&edit=${e.id}#modifier`}
                                  aria-label={`Modifier ${e.name}`}
                                  className="inline-flex h-8 items-center rounded-btn px-2.5 max-sm:h-11 text-meta font-semibold text-accent hover:bg-accent-soft"
                                >
                                  Modifier
                                </Link>
                              )}
                              {e.archivedAt ? (
                                <form action={archiveEquipmentAction}>
                                  <FormPending />
                                  <input type="hidden" name="id" value={e.id} />
                                  <input type="hidden" name="archived" value="0" />
                                  <button
                                    type="submit"
                                    className="inline-flex h-8 items-center rounded-btn px-2.5 max-sm:h-11 text-meta font-semibold text-muted hover:bg-surface-2 hover:text-fg"
                                  >
                                    Réactiver
                                  </button>
                                </form>
                              ) : (
                                <ActionForm
                                  action={deleteEquipmentAction}
                                  hidden={{ id: e.id }}
                                  className="space-y-0"
                                  submit="Supprimer"
                                  quoi={e.name}
                                  pending="…"
                                  confirm={`Supprimer « ${e.name} » ? S'il a déjà des relevés, ils restent dans les registres.`}
                                  buttonClass="inline-flex h-8 items-center rounded-btn px-2.5 max-sm:h-11 text-meta font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
                                />
                              )}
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
          {!addFirst && formulaire}
        </div>
      )}
    </>
  );
}

function FoldUnless({ open, children }: { open: boolean; children: React.ReactNode }) {
  return open ? (
    <>{children}</>
  ) : (
    <PhoneFold label="Nouveau frigo, four ou plaque" className="xl:self-start">
      {children}
    </PhoneFold>
  );
}
