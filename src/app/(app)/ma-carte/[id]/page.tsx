import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SEASONS } from "@/lib/carte/rules";
import { MenuCardError, getMenuCard, siblingCards } from "@/lib/services/menu-cards";
import { ActionForm } from "@/components/ui/action-form";
import { PageHeader, Select } from "@/components/ui/primitives";
import { CardEditor } from "../editor";
import { archiveMenuCardAction, duplicateMenuCardAction } from "../actions";

export const metadata: Metadata = { title: "Ma carte" };
const small = "inline-flex h-11 items-center whitespace-nowrap rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";

export default async function MenuCardPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const c = await getMenuCard(s.ctx, id).catch((e) => { if (e instanceof MenuCardError) notFound(); throw e; });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const versions = await siblingCards(s.ctx, c.sourceId);
  return (
    <>
      <PageHeader eyebrow={`Ma carte${c.season ? ` · ${SEASONS[c.season]}` : ""}`} title={c.title}
        description={`D'après ${c.fileName} · ${c.pages.length} page${c.pages.length > 1 ? "s" : ""} · ${c.items.length} textes modifiables`}
        actions={manage ? (
          <div className="flex flex-wrap items-end gap-2">
            <ActionForm action={duplicateMenuCardAction} hidden={{ id: c.id }} submit="Créer une version" pending="Copie…" buttonClass={small} className="flex items-end gap-2 space-y-0">
              <Select name="season" aria-label="Saison de la nouvelle version" defaultValue={c.season === "hiver" ? "ete" : c.season === "ete" ? "hiver" : ""} className="h-11 lg:h-9">
                <option value="">Copie</option>{Object.entries(SEASONS).map(([k, v]) => <option key={k} value={k}>Version {v.toLowerCase()}</option>)}
              </Select>
            </ActionForm>
            <ActionForm action={archiveMenuCardAction} hidden={{ id: c.id }} submit="Supprimer" pending="Suppression…" confirm="Retirer cette version de la carte de la liste ? Les PDF déjà téléchargés ne sont pas concernés." buttonClass={`${small} text-danger`} className="space-y-0" />
          </div>
        ) : undefined} />
      {versions.length > 1 && (
        <nav className="mb-4 flex flex-wrap gap-2 text-sm" aria-label="Versions de cette carte">
          {versions.map((v) => (
            <Link key={v.id} href={`/ma-carte/${v.id}`} aria-current={v.id === c.id ? "page" : undefined}
              className={`rounded-full border px-3 py-1 ${v.id === c.id ? "border-accent bg-accent text-white" : "border-border bg-surface hover:border-border-strong"}`}>{v.title}</Link>
          ))}
        </nav>
      )}
      <CardEditor id={c.id} title={c.title} season={c.season ?? ""} edits={c.edits} items={c.items} pages={c.pages.map(({ n, w, h, rotate }) => ({ n, w, h, rotate }))} canManage={manage} />
    </>
  );
}
