import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform";
import { AUDIENCES, listBackgroundsAdmin, themeLabel, type Audience } from "@/lib/services/poster-backgrounds";
import { POSTER_TEMPLATES, RESTAURANT_STYLES } from "@/lib/affichage/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { archiveBackgroundAction, updateBackgroundAction } from "../actions";
import { PlatformTabs, iconButton } from "../tabs";
import { AudienceFields } from "./audience";
import { BackgroundUploader } from "./uploader";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Administration ALTAIR · Fonds d'affiche" };
export const dynamic = "force-dynamic";

/** Fonds d'affiche partagés (v0.270) : déposés ici, proposés aux restaurants choisis dans Marketing › Affichage. */
export default async function PlatformBackgroundsPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { items, establishments } = await listBackgroundsAdmin(s.user.id);
  const estName = new Map(establishments.map((e) => [e.id, e.name]));
  const themes = [...new Set(items.map((i) => i.theme))].sort((a, b) => themeLabel(a).localeCompare(themeLabel(b), "fr"));
  const who = (i: (typeof items)[number]) => i.audience === "types" ? i.styles.map((x) => RESTAURANT_STYLES[x as keyof typeof RESTAURANT_STYLES] ?? x).join(", ")
    : i.audience === "restaurants" ? `${pluriel(i.establishmentIds.length, "restaurant")} : ${i.establishmentIds.slice(0, 3).map((id) => estName.get(id) ?? "?").join(", ")}${i.establishmentIds.length > 3 ? "…" : ""}`
    : AUDIENCES.tous;
  const noStyle = establishments.filter((e) => !e.style).length;
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="affichage" />
      <Card className="mb-6">
        <CardTitle hint="Les restaurants choisissent un fond pour leur affiche et y posent leurs textes. Plusieurs fonds par événement : chacun choisit le sien.">Ajouter des fonds d&apos;affiche</CardTitle>
        <BackgroundUploader establishments={establishments} />
        {noStyle > 0 && <p className="mt-3 text-xs text-muted">{pluriel(noStyle, "restaurant")} sans type : ils reçoivent les fonds « tous » et ceux qui les visent nommément. Le type se règle sur la fiche du client.</p>}
      </Card>
      {items.length === 0 ? <EmptyState title="Aucun fond pour l'instant">Ajoutez vos premiers fonds ci-dessus.</EmptyState> : (
        <div className="space-y-6">
          {themes.map((t) => (
            <Card key={t} data-background-theme={t}>
              <CardTitle hint={`${pluriel(items.filter((i) => i.theme === t).length, "fond")}`}>{themeLabel(t)}</CardTitle>
              <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
                {items.filter((i) => i.theme === t).map((i) => (
                  <li key={i.id} className="space-y-2" data-background={i.title}>
                    <Img src={`/plateforme/affichage/fond/${i.id}?mini=1`} alt={i.title} loading="lazy" className="aspect-[3/4] w-full rounded-btn border border-border object-cover" />
                    <p className="truncate text-sm font-medium">{i.title}</p>
                    <p className="text-xs text-muted">{i.width} × {i.height} px · <Badge tone={i.audience === "tous" ? "success" : "info"}>{AUDIENCES[i.audience as Audience] ?? i.audience}</Badge></p>
                    <p className="line-clamp-2 text-xs text-muted">{who(i)}</p>
                    <details>
                      <summary className={`${iconButton} cursor-pointer list-none`}>Modifier</summary>
                      <div className="mt-2 rounded-btn border border-border bg-surface p-3">
                        <ActionForm action={updateBackgroundAction} hidden={{ id: i.id }} submit="Enregistrer" pending="…">
                          <div><Label htmlFor={`t-${i.id}`}>Nom</Label><Input id={`t-${i.id}`} name="title" defaultValue={i.title} maxLength={120} /></div>
                          <div><Label htmlFor={`e-${i.id}`}>Événement</Label>
                            <Select id={`e-${i.id}`} name="theme" defaultValue={i.theme}>
                              <option value="tous">Tous les événements</option>
                              {POSTER_TEMPLATES.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
                            </Select></div>
                          <AudienceFields establishments={establishments} audience={i.audience} styles={i.styles} establishmentIds={i.establishmentIds} idPrefix={i.id} />
                        </ActionForm>
                        <ActionForm action={archiveBackgroundAction} hidden={{ id: i.id }} submit="Retirer ce fond" pending="…" confirm="Retirer ce fond ? Il ne sera plus proposé ; les affiches déjà faites le gardent."
                          buttonClass={`${iconButton} mt-2 text-danger`} className="space-y-0" />
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
