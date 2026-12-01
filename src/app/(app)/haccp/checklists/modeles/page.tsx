import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listChecklistTemplates } from "@/lib/services/haccp-routines";
import { establishmentTeams } from "@/lib/services/service-day";
import { SERVICE_MOMENTS } from "@/lib/ops/service";
import { Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../../scope-data";
import { saveChecklistTemplateAction } from "../../actions";

export const metadata: Metadata = { title: "Modèle de check-list" };

export default async function ChecklistTemplatePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const editId = typeof sp.edit === "string" ? sp.edit : null;
  const t = est && editId ? (await listChecklistTemplates(s.ctx, est.id, { includeArchived: true })).find((x) => x.template.id === editId)?.template : undefined;
  const teams = est ? await establishmentTeams(s.ctx, est.id) : [];
  const select = "h-10 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm text-fg";
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="ALTAIR HACCP" title={t ? `Modifier « ${t.name} »` : "Nouvelle check-list"}
        description="Un point de contrôle par ligne. Les check-lists déjà remplies gardent leurs points d'origine."
        actions={est && <Link href={`/haccp/checklists?e=${est.id}`} className="text-sm text-muted hover:text-fg">Retour</Link>} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <Card>
          <ActionForm action={saveChecklistTemplateAction} hidden={{ establishmentId: est.id, ...(t ? { id: t.id } : {}) }} submit={t ? "Enregistrer" : "Créer la check-list"}>
            <div><Label htmlFor="cl-name" required>Nom</Label><Input id="cl-name" name="name" required maxLength={80} defaultValue={t?.name ?? ""} placeholder="Ex. Ouverture, Fermeture, Fin de service" /></div>
            <div className="max-w-48">
              <Label htmlFor="cl-due">À faire avant (facultatif)</Label>
              <Input id="cl-due" name="dueBy" type="time" defaultValue={t?.dueBy ?? ""} />
              <p className="mt-1 text-xs text-muted">Passé cette heure sans check-list remplie, l&apos;alerte devient importante.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="cl-moment">Moment du service</Label>
                <select id="cl-moment" name="moment" defaultValue={t?.moment ?? ""} className={select}>
                  <option value="">Dans la journée</option>
                  {SERVICE_MOMENTS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                </select>
              </div>
              <div>
                <Label htmlFor="cl-team">Équipe du planning</Label>
                <select id="cl-team" name="team" defaultValue={t?.team ?? ""} className={select}>
                  <option value="">Toute l&apos;équipe</option>
                  {[...new Set([...(t?.team ? [t.team] : []), ...teams])].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <p className="text-xs text-muted sm:col-span-2">Attribution automatique depuis le planning du jour : l&apos;ouverture revient à qui commence le plus tôt dans l&apos;équipe, la fermeture à qui finit le plus tard, le reste à toute l&apos;équipe présente. Chacun la retrouve dans « Mon service ».</p>
            </div>
            <div>
              <Label htmlFor="cl-items" required>Points de contrôle (un par ligne)</Label>
              <textarea id="cl-items" name="items" required rows={12} defaultValue={t?.items.map((x, i) => (t.photoItems?.includes(i) ? `${x} [photo]` : x)).join("\n") ?? ""} placeholder={"Mains lavées, tenue propre\nTempératures relevées\nAlarme activée [photo]"}
                className="w-full rounded-lg border border-border bg-surface-2 p-3 text-sm text-fg focus:border-accent focus:outline-none" />
              <p className="mt-1 text-xs text-muted">Ajoutez « [photo] » à la fin d&apos;un point pour exiger une photo de preuve (prise avec le téléphone au moment du contrôle).</p>
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
