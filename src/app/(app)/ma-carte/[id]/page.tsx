import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SEASONS } from "@/lib/carte/rules";
import { MenuCardError, getMenuCard, menuCardFontStacks, menuCardPublicUrl, siblingCards, todayCardUnchecked } from "@/lib/services/menu-cards";
import { qrPath } from "@/lib/reputation/review-card";
import { getBrand } from "@/lib/services/studio";
import { brandSwatches } from "@/lib/charte/rules";
import { ActionForm } from "@/components/ui/action-form";
import { PageHeader, Select } from "@/components/ui/primitives";
import { CardEditor } from "../editor";
import { canvaDesignFor, canvaStatus } from "@/lib/services/canva";
import { CanvaButton } from "@/components/canva/canva-button";
import { openCardInCanvaAction, pullCanvaDesignAction } from "../../canva/actions";
import { archiveMenuCardAction, duplicateMenuCardAction } from "../actions";

export const metadata: Metadata = { title: "Ma carte" };
const small = "inline-flex h-11 items-center whitespace-nowrap rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";

export default async function MenuCardPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const c = await getMenuCard(s.ctx, id).catch((e) => { if (e instanceof MenuCardError) notFound(); throw e; });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const [versions, fontStacks, today] = await Promise.all([siblingCards(s.ctx, c.sourceId), menuCardFontStacks(s.ctx, c).catch(() => ({})), todayCardUnchecked(s.ctx.organizationId, c.establishmentId)]);
  const publicUrl = c.publicToken ? menuCardPublicUrl(c.publicToken) : null;
  // v0.405 : couleurs de Ma charte en pastilles dans l'éditeur (si la charte est réglée).
  const brand = await getBrand(s.ctx, c.establishmentId);
  const brandColors = brand.configured ? brandSwatches(brand) : undefined;
  const [canva, linked] = manage ? await Promise.all([canvaStatus(s.ctx, c.establishmentId), canvaDesignFor(s.ctx, { menuCardId: c.id })]) : [null, null];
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
      {canva?.state === "connected" && (
        <div className="mb-4 flex flex-wrap items-start gap-3" data-canva-card>
          <CanvaButton run={openCardInCanvaAction.bind(null, c.id)} label="Modifier dans Canva" pending="Ouverture dans Canva…" />
          {linked && <CanvaButton run={pullCanvaDesignAction.bind(null, linked.id)} label="Récupérer depuis Canva" pending="Récupération…" internal />}
          <p className="max-w-md text-xs text-muted">Dans Canva, cliquez sur « Retour » quand vous avez fini : la carte revient ici avec les changements faits dans Canva (elle remplace alors cette version, textes de nouveau modifiables).</p>
        </div>
      )}
      {canva?.state === "disconnected" && (
        <p className="mb-4 text-sm text-muted">Envie de la modifier dans Canva ? <Link href="/ma-carte" className="font-semibold text-accent underline">Reliez votre compte Canva</Link> depuis Ma carte (gratuit).</p>
      )}
      {versions.length > 1 && (
        <nav className="mb-4 flex flex-wrap gap-2 text-sm" aria-label="Versions de cette carte">
          {versions.map((v) => (
            <Link key={v.id} href={`/ma-carte/${v.id}`} aria-current={v.id === c.id ? "page" : undefined}
              className={`rounded-full border px-3 py-1 ${v.id === c.id ? "border-accent bg-accent text-white" : "border-border bg-surface hover:border-border-strong"}`}>{v.title}</Link>
          ))}
        </nav>
      )}
      <CardEditor id={c.id} title={c.title} season={c.season ?? ""} edits={c.edits} layout={c.layout} items={c.items} pages={c.pages.map(({ n, w, h, rotate }) => ({ n, w, h, rotate }))} canManage={manage} fontStacks={fontStacks} brandColors={brandColors}
        publicUrl={publicUrl} qr={publicUrl ? qrPath(publicUrl) : null} soldOut={c.soldOut}
        schedule={c.schedule} isToday={today?.id === c.id} priceHistory={c.priceHistory} />
    </>
  );
}
