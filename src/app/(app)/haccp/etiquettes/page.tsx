import type { Metadata } from "next";
import Link from "next/link";
import { Printer, Settings2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { labelChoices, listKitchenLabels } from "@/lib/services/kitchen-labels";
import { KITCHEN_LABEL_KINDS, kitchenLabelKindLabel, labelFormat, type KitchenLabelKind } from "@/lib/haccp/kitchen-labels";
import { allergenLabel } from "@/lib/recipes/allergens";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker, fmtDateTime } from "../ui";
import { LabelForm } from "./label-form";
import { cancelLabelAction } from "./actions";

export const metadata: Metadata = { title: "Étiquettes cuisine" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const parisHour = () => Number(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }).format(new Date()));

export default async function LabelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"), canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const today = todayParis();
  const [rows, choices] = est ? await Promise.all([listKitchenLabels(s.ctx, est.id, { search: q || null }), canRecord ? labelChoices(s.ctx) : null]) : [[], null];
  const kindParam = typeof sp.type === "string" && KITCHEN_LABEL_KINDS.some((k) => k.code === sp.type) ? (sp.type as KitchenLabelKind) : "production";
  const fiche = typeof sp.fiche === "string" && choices?.recipes.some((r) => r.id === sp.fiche) ? sp.fiche : "";
  const todayIds = rows.filter((r) => !r.cancelledAt && todayParis(r.producedAt) === today).map((r) => r.id);
  const pdf = (ids: string[], extra = "") => `/haccp/etiquettes/pdf?ids=${ids.join(",")}${extra}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Étiquettes cuisine"
        description="Préparations maison avec leur composition et leurs allergènes en gras, DLC secondaire des produits entamés et plats témoins : n° de lot automatique, DLC calculée, impression sur Brother 62 mm ou 102 mm (AirPrint depuis l'iPad). Chaque étiquette alimente la traçabilité et le rappel des DLC."
        actions={<div className="flex flex-wrap items-end gap-2">
          <Link href={`/haccp/etiquettes/conservation${est ? `?e=${est.id}` : ""}`} className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"><Settings2 className="h-4 w-4" aria-hidden /> Durées de conservation</Link>
          <EstablishmentPicker action="/haccp/etiquettes" establishments={scope.establishments} selected={est?.id ?? ""} />
        </div>} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          {canRecord && choices && (
            <Card className="min-w-0 xl:self-start">
              <CardTitle hint="Le PDF s'ouvre au format du rouleau">Nouvelle étiquette</CardTitle>
              <LabelForm establishmentId={est.id} recipes={choices.recipes} items={choices.items} canManage={canManage} today={today}
                defaultService={parisHour() < 16 ? "midi" : "soir"} initialKind={fiche && kindParam === "production" ? "production" : kindParam} initialRecipeId={fiche} />
              <details className="mt-5 text-xs leading-relaxed text-muted">
                <summary className="cursor-pointer text-[13px] font-medium text-fg/90">Imprimer sur une Brother</summary>
                <ul className="mt-2 list-disc space-y-1 pl-4">
                  <li>iPad ou iPhone : le PDF s&apos;ouvre, touchez Partager puis Imprimer et choisissez l&apos;imprimante (QL-820NWB, QL-1110NWB : AirPrint en Wi-Fi).</li>
                  <li>Ordinateur : imprimez le PDF en « taille réelle » (100 %), papier {labelFormat("62x100").label.split(" · ")[0]} ou 102 mm selon le rouleau.</li>
                  <li>Rouleaux : 62 × 29 mm (DK-11209), 62 × 100 mm (DK-11202) ou continu 62 mm, 102 × 152 mm (DK-11241) ou continu 102 mm.</li>
                  <li>Le QR code renvoie à la recherche du lot dans ALTAIR (rappel produit en quelques secondes).</li>
                </ul>
              </details>
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle hint={q ? "3 dernières années" : "30 derniers jours"}
              action={todayIds.length > 1 ? <a href={pdf(todayIds)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"><Printer className="h-4 w-4" aria-hidden /> Réimprimer celles du jour ({todayIds.length})</a> : undefined}>
              {q ? `Recherche « ${q} »` : "Étiquettes imprimées"}
            </CardTitle>
            <form method="get" action="/haccp/etiquettes" className="mb-4 flex gap-2" role="search">
              <input type="hidden" name="e" value={est.id} />
              <input name="q" defaultValue={q} maxLength={60} aria-label="Rechercher un produit ou un lot" placeholder="Produit, n° de lot…" className="h-11 min-w-0 flex-1 rounded-[10px] border border-border px-3 text-sm text-fg" />
              <button type="submit" className="h-11 rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Rechercher</button>
            </form>
            {!rows.length ? <EmptyState title={q ? "Aucun résultat" : "Aucune étiquette imprimée"}>{q ? "Essayez un autre nom ou n° de lot." : "La première étiquette apparaîtra ici avec son lot et sa DLC."}</EmptyState> : (
              <ul className="divide-y divide-border">{rows.map((r) => {
                const expired = !r.cancelledAt && r.dlc < today;
                return (
                  <li key={r.id} className={`flex flex-wrap items-start gap-3 py-3 ${r.cancelledAt ? "opacity-50" : ""}`}>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-medium text-fg">{r.productLabel} <Badge className="ml-1">{kitchenLabelKindLabel(r.kind)}</Badge>{expired && <Badge tone="danger" className="ml-1">DLC dépassée</Badge>}</p>
                      <p className="text-xs text-muted">
                        <span className="font-mono">{r.lotNumber}</span> · {r.kind === "temoin" ? "garder jusqu'au" : "DLC"} <strong className="text-fg">{frDay(r.dlc)}</strong>
                        {r.kind !== "temoin" && ` (J+${r.shelfLifeDays})`}{r.service && ` · ${r.service}`}{r.quantity && ` · ${r.quantity}`}{r.supplierLot && ` · lot fournisseur ${r.supplierLot}`}
                      </p>
                      {r.allergens.length > 0 && <p className="text-xs"><span className="text-muted">Allergènes </span><strong>{r.allergens.map(allergenLabel).join(", ")}</strong></p>}
                      <p className="text-[11px] text-muted">{fmtDateTime(r.producedAt)} · {r.by} · {labelFormat(r.format).label.split(" · ")[0]} × {r.copies}</p>
                      {r.cancelledAt && <p className="text-[11px] text-danger">Annulée : {r.cancelReason}</p>}
                    </div>
                    {!r.cancelledAt && (
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <a href={pdf([r.id], "&copies=1")} target="_blank" rel="noopener" className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"><Printer className="h-4 w-4" aria-hidden /> Réimprimer</a>
                        {canManage && <CancelForm id={r.id} action={cancelLabelAction} />}
                      </div>
                    )}
                  </li>
                );
              })}</ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
