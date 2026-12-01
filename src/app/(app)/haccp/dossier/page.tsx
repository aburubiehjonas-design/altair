import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Dossier HACCP" };
const minus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function DossierPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const today = todayParis();
  const input = "h-12 w-full rounded-[10px] border border-border px-3 text-base text-fg";
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Dossier HACCP"
        description="Tous les enregistrements d'un établissement sur une période, en un PDF à présenter lors d'un contrôle sanitaire : températures, réceptions, températures produit, huiles, nettoyage, check-lists et traçabilité." />
      {!scope.establishments.length ? <EmptyState title="Aucun établissement accessible" /> : (
        <Card className="max-w-xl">
          <CardTitle>Éditer le dossier</CardTitle>
          <form method="get" action="/haccp/dossier/pdf" className="space-y-4">
            <div><label htmlFor="d-e" className="mb-1.5 block text-[13px] font-medium text-fg">Établissement</label>
              <select id="d-e" name="e" defaultValue={scope.selection ?? scope.establishments[0]!.id} className={input}>
                {scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label htmlFor="d-f" className="mb-1.5 block text-[13px] font-medium text-fg">Du</label><input id="d-f" name="from" type="date" required defaultValue={minus(today, 30)} max={today} className={input} /></div>
              <div><label htmlFor="d-t" className="mb-1.5 block text-[13px] font-medium text-fg">Au</label><input id="d-t" name="to" type="date" required defaultValue={today} max={today} className={input} /></div>
            </div>
            <p className="text-xs text-muted">Un an au maximum ; pour une période très chargée (plus de 20 000 enregistrements dans une rubrique), le téléchargement est refusé avec un message : découpez alors la période en plusieurs dossiers. Les enregistrements annulés figurent avec leur motif. Les photos d'étiquettes restent consultables dans Traçabilité.</p>
            <button type="submit" className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong shadow-accent">Télécharger le PDF</button>
          </form>
        </Card>
      )}
    </>
  );
}
