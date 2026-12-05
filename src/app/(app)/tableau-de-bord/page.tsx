import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getDashboardLayout } from "@/lib/services/dashboard-layout";
import { DASHBOARD_PRESETS, blockDef, presetLabel, sizesFor } from "@/lib/dashboard/layouts";
import { LayoutEditor } from "./layout-editor";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { applyPresetAction, resetLayoutAction, saveLayoutAction } from "./actions";

export const metadata: Metadata = { title: "Personnaliser le tableau de bord" };

export default async function DashboardSettingsPage() {
  const s = await requirePage("dashboard.view");
  const layout = await getDashboardLayout(s.ctx);
  const blocks = layout.blocks.filter((b) => layout.allowed(b.key));
  return (
    <>
      <PageHeader eyebrow={s.org.name} title="Personnaliser le tableau de bord"
        description={<>Partez du tableau de bord de votre fonction, puis ajoutez ou retirez des widgets, déplacez-les (glisser-déposer ou flèches) et choisissez leur taille. Ce réglage ne vaut que pour vous ; seuls les widgets que votre rôle peut consulter sont proposés. Affichage actuel : <strong>{presetLabel(layout.preset)}</strong>.</>}
        actions={<Link href="/" className={buttonClass("secondary", "sm") + " h-9"}>Retour au tableau de bord</Link>} />
      <Card className="mb-6">
        <CardTitle hint={layout.suggested !== "complet" ? `Suggestion pour votre rôle : ${presetLabel(layout.suggested)}` : undefined}>Par fonction</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {DASHBOARD_PRESETS.map((p) => {
            const visible = p.blocks.filter((k) => layout.allowed(k));
            return (
              <div key={p.code} className={`flex flex-col rounded-[14px] border p-4 ${layout.preset === p.code ? "border-accent bg-accent-soft/40" : "border-border bg-surface"}`} data-preset={p.code}>
                <p className="font-medium">{p.label} {p.code === layout.suggested && <Badge tone="accent">suggéré</Badge>}</p>
                <p className="mt-1 mb-3 text-xs leading-snug text-muted">{p.hint}{visible.length < p.blocks.length ? ` · ${p.blocks.length - visible.length} widget(s) hors de vos droits` : ""}</p>
                <ActionForm action={applyPresetAction} hidden={{ preset: p.code }} submit={layout.preset === p.code ? "Appliqué" : "Utiliser"} buttonClass={buttonClass(layout.preset === p.code ? "secondary" : "primary", "sm")} className="mt-auto" />
              </div>
            );
          })}
        </div>
      </Card>
      <Card className="max-w-3xl">
        <CardTitle hint="En haut de la liste = en haut du tableau de bord. Petit : 1 colonne, moyen : 2, large : toute la ligne.">Widgets affichés, ordre et taille</CardTitle>
        <ActionForm action={saveLayoutAction} submit="Enregistrer mon tableau de bord">
          <LayoutEditor rows={blocks.map((b) => ({ key: b.key, label: blockDef(b.key).label, visible: b.visible, size: b.size, sizes: sizesFor(b.key) }))} />
        </ActionForm>
        {layout.saved && <ActionForm action={resetLayoutAction} submit="Revenir à l'affichage par défaut" buttonClass={buttonClass("ghost", "sm")} className="mt-3" />}
      </Card>
    </>
  );
}
