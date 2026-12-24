import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listChecklistTemplates } from "@/lib/services/haccp/haccp-routines";
import { Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../../scope-data";
import { saveChecklistTemplateAction } from "../../actions";

export const metadata: Metadata = { title: "Modèle de liste de contrôle" };

export default async function ChecklistTemplatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const editId = typeof sp.edit === "string" ? sp.edit : null;
  const t =
    est && editId
      ? (await listChecklistTemplates(s.ctx, est.id, { includeArchived: true })).find((x) => x.template.id === editId)
          ?.template
      : undefined;
  return (
    <div className="max-w-2xl">
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title={t ? `Modifier « ${t.name} »` : "Nouvelle liste de contrôle"}
        description="Un point de contrôle par ligne. Les listes de contrôle déjà remplies gardent leurs points d'origine."
        actions={
          est && (
            <Link
              href={`/haccp/checklists?e=${est.id}`}
              className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Retour aux listes
            </Link>
          )
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card>
          <ActionForm
            action={saveChecklistTemplateAction}
            hidden={{ establishmentId: est.id, ...(t ? { id: t.id } : {}) }}
            submit={t ? "Enregistrer" : "Créer la liste de contrôle"}
          >
            {t && <OpenedSince />}
            <div>
              <Label htmlFor="cl-name" required>
                Nom
              </Label>
              <Input
                id="cl-name"
                name="name"
                required
                maxLength={80}
                defaultValue={t?.name ?? ""}
                placeholder="Ex. Fin de service, Contrôle hebdomadaire"
              />
            </div>
            <div className="[&>input]:max-w-48">
              <Label htmlFor="cl-due">À faire avant (facultatif)</Label>
              <Input id="cl-due" name="dueBy" type="time" defaultValue={t?.dueBy ?? ""} />
              <p className="mt-1 text-xs text-muted">
                Passé cette heure sans liste de contrôle remplie, l&apos;alerte devient importante.
              </p>
            </div>
            <div>
              <Label htmlFor="cl-items" required>
                Points de contrôle (un par ligne)
              </Label>
              <textarea
                id="cl-items"
                name="items"
                required
                rows={12}
                defaultValue={t?.items.map((x, i) => (t.photoItems?.includes(i) ? `${x} [photo]` : x)).join("\n") ?? ""}
                placeholder={"Mains lavées, tenue propre\nTempératures relevées\nAlarme activée [photo]"}
                className="w-full rounded-btn border border-border bg-field p-3 text-sm text-fg shadow-xs placeholder:text-muted"
              />
              <p className="mt-1 text-xs text-muted">
                Ajoutez «&nbsp;[photo]&nbsp;» à la fin d&apos;un point pour exiger une photo de preuve (prise avec le
                téléphone au moment du contrôle).
              </p>
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
