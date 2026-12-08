import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_CARD_PAGES, SEASONS } from "@/lib/carte/rules";
import { listMenuCards } from "@/lib/services/menu-cards";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { uploadMenuCardAction } from "./actions";

export const metadata: Metadata = { title: "Ma carte" };
const frDate = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" });

export default async function MaCartePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const rows = await listMenuCards(s.ctx, scope.establishmentIds);
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Ma carte"
        description="Déposez votre carte en PDF : la mise en page reste la vôtre, et chaque texte devient modifiable à sa place (plats, descriptions, prix). Faites vos versions d'hiver et d'été, augmentez tous les prix en un geste, puis téléchargez le PDF prêt à imprimer." />
      {manage && est && (
        <Card className="mb-5" data-card-upload>
          <CardTitle hint={`PDF exporté depuis votre logiciel (Canva, Word, InDesign…), ${MAX_CARD_PAGES} pages et 4,5 Mo au plus. Une carte scannée ou photographiée n'a pas de texte lisible : elle n'est pas encore prise en charge.`}>
            Déposer ma carte{scope.establishments.length > 1 ? ` · ${est.name}` : ""}
          </CardTitle>
          <ActionForm action={uploadMenuCardAction} hidden={{ establishmentId: est.id }} submit="Déposer et modifier" pending="Lecture de la carte…" className="grid grid-cols-1 items-end gap-3 space-y-0 sm:grid-cols-4">
            <div className="sm:col-span-2"><Label htmlFor="carte-pdf">Fichier PDF</Label>
              <input id="carte-pdf" name="pdf" type="file" accept="application/pdf,.pdf" required
                className="block w-full rounded-[10px] border border-border bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:font-semibold" /></div>
            <div><Label htmlFor="carte-title">Nom (facultatif)</Label><Input id="carte-title" name="title" maxLength={120} placeholder="Ma carte" /></div>
            <div><Label htmlFor="carte-season">Saison</Label>
              <Select id="carte-season" name="season" defaultValue=""><option value="">Toute l&apos;année</option>{Object.entries(SEASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          </ActionForm>
        </Card>
      )}
      {rows.length === 0 ? (
        <EmptyState title="Aucune carte pour l'instant">{manage ? "Déposez le PDF de votre carte ci-dessus pour la modifier dans ALTAIR." : "Aucune carte n'a encore été déposée."}</EmptyState>
      ) : (
        <Card className="p-0">
          <div className="px-4 pt-4"><CardTitle>Mes cartes</CardTitle></div>
          <ul className="divide-y divide-border">{rows.map((r) => (
            <li key={r.id}><Link href={`/ma-carte/${r.id}`} className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-surface-2" data-menu-card={r.title}>
              {r.season && <Badge tone="info">{SEASONS[r.season]}</Badge>}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
              <span className="text-xs text-muted">
                {r.editCount ? `${r.editCount} texte${r.editCount > 1 ? "s" : ""} modifié${r.editCount > 1 ? "s" : ""}` : "telle que déposée"} · {r.fileName}
                {scope.selection === "all" ? ` · ${r.establishmentName}` : ""} · modifiée le {frDate(r.updatedAt)}
              </span>
            </Link></li>
          ))}</ul>
        </Card>
      )}
    </>
  );
}
