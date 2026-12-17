import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getDashboardLayout } from "@/lib/services/steering/dashboard-layout";
import { DASHBOARD_PRESETS, blockDef, presetLabel } from "@/lib/dashboard/layouts";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, PageHeader, buttonClass } from "@/components/ui/primitives";
import { applyPresetAction, resetLayoutAction, saveLayoutAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Personnaliser le centre de commande" };

export default async function DashboardSettingsPage() {
  const s = await requirePage("dashboard.view");
  const layout = await getDashboardLayout(s.ctx);
  const blocks = layout.blocks.filter((b) => layout.allowed(b.key));
  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Personnaliser le centre de commande"
        description={
          <>
            Choisissez le tableau de bord de votre fonction, puis affichez, masquez et ordonnez les blocs. Ce réglage ne
            vaut que pour vous ; seuls les blocs que votre rôle peut consulter sont proposés. Affichage actuel :{" "}
            <strong>{presetLabel(layout.preset)}</strong>.
          </>
        }
        actions={
          <Link href="/" className={buttonClass("secondary", "sm") + " h-9"}>
            Retour au centre de commande
          </Link>
        }
      />
      <Card className="mb-6">
        <CardTitle
          hint={
            layout.suggested !== "complet" ? `Suggestion pour votre rôle : ${presetLabel(layout.suggested)}` : undefined
          }
        >
          Par fonction
        </CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {DASHBOARD_PRESETS.map((p) => {
            const visible = p.blocks.filter((k) => layout.allowed(k));
            return (
              <div
                key={p.code}
                className={`flex flex-col rounded-tile border p-4 ${layout.preset === p.code ? "border-accent bg-accent-soft/40" : "border-border bg-surface"}`}
                data-preset={p.code}
              >
                <p className="font-medium">
                  {p.label} {p.code === layout.suggested && <Badge tone="accent">suggéré</Badge>}
                </p>
                <p className="mt-1 mb-3 text-xs leading-snug text-muted">
                  {p.hint}
                  {visible.length < p.blocks.length
                    ? ` · ${pluriel(p.blocks.length - visible.length, "bloc")} hors de vos droits`
                    : ""}
                </p>
                <ActionForm
                  action={applyPresetAction}
                  hidden={{ preset: p.code }}
                  submit={layout.preset === p.code ? "Appliqué" : "Utiliser"}
                  buttonClass={buttonClass(layout.preset === p.code ? "secondary" : "primary", "sm")}
                  className="mt-auto"
                />
              </div>
            );
          })}
        </div>
      </Card>
      <Card className="max-w-2xl">
        <CardTitle hint="Rang 1 en haut ; les tuiles qui se suivent s'affichent côte à côte">
          Blocs affichés et ordre
        </CardTitle>
        <ActionForm action={saveLayoutAction} submit="Enregistrer ma disposition">
          <ul className="divide-y divide-border/60 text-sm">
            {blocks.map((b, i) => (
              <li key={b.key} className="flex items-center gap-3 py-2" data-layout-block={b.key}>
                <Input
                  name={`rank:${b.key}`}
                  type="number"
                  min={1}
                  max={99}
                  defaultValue={i + 1}
                  aria-label={`Rang de ${blockDef(b.key).label}`}
                  className="h-8 w-16 text-xs"
                />
                <label className="flex flex-1 items-center gap-2">
                  <input type="checkbox" name={`show:${b.key}`} defaultChecked={b.visible} /> {blockDef(b.key).label}
                </label>
                <Badge>{blockDef(b.key).size === "large" ? "grand bloc" : "tuile"}</Badge>
              </li>
            ))}
          </ul>
        </ActionForm>
        {layout.saved && (
          <ActionForm
            action={resetLayoutAction}
            submit="Revenir à l'affichage par défaut"
            buttonClass={buttonClass("ghost", "sm")}
            className="mt-3"
          />
        )}
      </Card>
    </>
  );
}
