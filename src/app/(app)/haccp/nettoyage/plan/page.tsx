import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { cleaningPlan } from "@/lib/services/haccp-routines";
import { CLEANING_FREQUENCIES, cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../../scope-data";
import { archiveCleaningAction, cleaningPresetAction, saveCleaningTaskAction, saveZoneAction } from "../../actions";
import { EstablishmentPicker } from "../../ui";

export const metadata: Metadata = { title: "Modifier le plan de nettoyage" };

function Archive({ kind, id, archived }: { kind: "zone" | "task"; id: string; archived: boolean }) {
  return (
    <form action={archiveCleaningAction} className="inline">
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /><input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <button type="submit" className="inline-flex h-8 shrink-0 items-center rounded-[10px] px-2.5 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg">{archived ? "Réactiver" : "Archiver"}</button>
    </form>
  );
}

export default async function CleaningPlanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const plan = est ? await cleaningPlan(s.ctx, est.id, { includeArchived: true }) : [];
  const active = plan.filter((z) => !z.zone.archivedAt);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Modifier le plan de nettoyage"
        description="Zones, postes à nettoyer, fréquence et méthode (produit, dosage). Archiver garde l'historique."
        actions={<><EstablishmentPicker action="/haccp/nettoyage/plan" establishments={scope.establishments} selected={est?.id ?? ""} />
          {est && <Link href={`/haccp/nettoyage?e=${est.id}`} className="inline-flex h-10 items-center self-end rounded-[10px] px-3 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg">Retour au nettoyage</Link>}</>} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            {!plan.length && <EmptyState title="Aucune zone"><div className="mt-3"><ActionForm action={cleaningPresetAction} hidden={{ establishmentId: est.id }} submit="Créer un plan type" /></div></EmptyState>}
            {plan.map(({ zone, tasks }) => (
              <Card key={zone.id} className={zone.archivedAt ? "opacity-60" : undefined}>
                <CardTitle action={<Archive kind="zone" id={zone.id} archived={!!zone.archivedAt} />}>{zone.name}{zone.archivedAt && <Badge className="ml-2">archivée</Badge>}</CardTitle>
                <ul className="divide-y divide-border/60">
                  {tasks.map((t) => (
                    <li key={t.id} className={`flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0 ${t.archivedAt ? "opacity-50" : ""}`}>
                      <div className="min-w-0 flex-1"><p className="text-sm font-medium">{t.name}</p><p className="text-[11px] text-muted">{cleaningFrequencyLabel(t.frequency)}{t.method ? ` · ${t.method}` : ""}{t.dueBy ? ` · avant ${t.dueBy.replace(":", " h ")}` : ""}</p>
                        {!t.archivedAt && (
                          <ActionForm action={saveCleaningTaskAction} hidden={{ id: t.id, zoneId: t.zoneId, name: t.name, frequency: t.frequency, method: t.method ?? "" }} submit="OK" className="mt-2 flex flex-wrap items-center gap-2 space-y-0 [&>*]:!my-0"
                            buttonClass="inline-flex h-9 items-center rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50">
                            <label htmlFor={`due-${t.id}`} className="text-[11px] text-muted">À faire avant</label>
                            <input id={`due-${t.id}`} name="dueBy" type="time" defaultValue={t.dueBy ?? ""} className="h-9 rounded-[10px] border border-border px-2 text-sm text-fg" data-due-for={t.name} />
                          </ActionForm>
                        )}
                      </div>
                      <Archive kind="task" id={t.id} archived={!!t.archivedAt} />
                    </li>
                  ))}
                  {!tasks.length && <li className="py-2 text-sm text-muted">Aucun poste.</li>}
                </ul>
              </Card>
            ))}
          </div>
          <div className="space-y-6 xl:self-start">
            <Card>
              <CardTitle>Ajouter un poste</CardTitle>
              {!active.length ? <p className="text-sm text-muted">Créez d&apos;abord une zone.</p> : (
                <ActionForm action={saveCleaningTaskAction} submit="Ajouter le poste" reset>
                  <div><Label htmlFor="ct-zone" required>Zone</Label><Select id="ct-zone" name="zoneId">{active.map((z) => <option key={z.zone.id} value={z.zone.id}>{z.zone.name}</option>)}</Select></div>
                  <div><Label htmlFor="ct-name" required>Poste à nettoyer</Label><Input id="ct-name" name="name" required maxLength={120} placeholder="Ex. Trancheuse, Plan de travail froid" /></div>
                  <div><Label htmlFor="ct-freq" required>Fréquence</Label><Select id="ct-freq" name="frequency" defaultValue="jour">{CLEANING_FREQUENCIES.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</Select></div>
                  <div><Label htmlFor="ct-method">Méthode, produit, dosage</Label><Input id="ct-method" name="method" maxLength={300} placeholder="Ex. Désinfectant X, 2 %, rinçage" /></div>
                  <div><Label htmlFor="ct-due">À faire avant (facultatif)</Label><Input id="ct-due" name="dueBy" type="time" /></div>
                </ActionForm>
              )}
            </Card>
            <Card>
              <CardTitle>Ajouter une zone</CardTitle>
              <ActionForm action={saveZoneAction} hidden={{ establishmentId: est.id }} submit="Ajouter la zone" reset>
                <div><Label htmlFor="cz-name" required>Nom</Label><Input id="cz-name" name="name" required maxLength={80} placeholder="Ex. Cuisine, Plonge, Cave" /></div>
              </ActionForm>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
