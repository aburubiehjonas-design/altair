import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import { requirePage } from "@/lib/auth/session";
import { supplierComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { D } from "@/lib/finance";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { cn } from "@/components/ui/cn";
import { Badge, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { eurosCourts } from "@/lib/purchasing/delivery-fee-text";
import { trouveMots } from "@/lib/format/sans-accent";

import { PAGE } from "./commun";
import { VueFournisseurs } from "./vue-fournisseurs";
import { VueProduits } from "./vue-produits";

export const metadata: Metadata = { title: "Comparatif fournisseurs" };

export default async function OffersComparisonPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [data, logos] = await Promise.all([
    supplierComparison(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
  ]);
  const vue = sp.vue === "produits" ? "produits" : "fournisseurs";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const famille = typeof sp.famille === "string" ? sp.famille : "";
  const families = [...new Set(data.products.map((p) => p.item.family).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const products = data.products
    .filter((p) => (!famille || p.item.family === famille) && trouveMots(p.item.name, q))
    .sort((a, b) => {
      const sa = a.saving.value ? new D(a.saving.value) : new D(-1),
        sb = b.saving.value ? new D(b.saving.value) : new D(-1);
      return (
        sb.comparedTo(sa) ||
        (b.paidGapPct ?? new D(-1)).comparedTo(a.paidGapPct ?? new D(-1)) ||
        a.item.name.localeCompare(b.item.name, "fr")
      );
    });
  const pages = Math.max(1, Math.ceil(products.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const href = (o: { vue?: string; page?: number }) => {
    const p = new URLSearchParams();
    const v = o.vue ?? vue;
    if (v !== "fournisseurs") p.set("vue", v);
    if (scope.selection !== "all") p.set("e", scope.selection);
    if (famille && v === "produits") p.set("famille", famille);
    if (q && v === "produits") p.set("q", q);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    return `/achats/comparatif${p.size ? `?${p}` : ""}`;
  };
  const k = data.kpis;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Comparatif fournisseurs"
        description="Les prix de vos fournisseurs comparés au kilo, au litre ou à la pièce. Les économies sont estimées sur ce que vous avez acheté en 12 mois : ce n'est pas un résultat comptable."
      />

      {scope.establishments.length > 1 && (
        <AutoForm className="mb-4 flex flex-wrap items-center gap-2" label="Établissement">
          {vue !== "fournisseurs" && <input type="hidden" name="vue" value={vue} />}
          <Select name="e" defaultValue={scope.selection} className="h-9 w-auto text-meta" aria-label="Établissement">
            <option value="all">Tous les établissements</option>
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </AutoForm>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-comparatif-kpis>
        <Kpi label="Produits comparables" value={String(k.comparable)} hint="vendus par au moins 2 fournisseurs" />
        <Kpi
          label="Achetés au meilleur prix"
          value={k.withPaid ? `${Math.round((k.atBest / k.withPaid) * 100)} %` : null}
          hint={
            k.withPaid ? `${k.atBest} sur ${k.withPaid}, d'après le dernier prix payé` : "aucun achat de ces produits"
          }
        />
        <Kpi
          label="Économies possibles sur 12 mois"
          estimate
          value={k.totalSaving.value === null ? null : eurosCourts(new D(k.totalSaving.value))}
          hint="en achetant chaque produit au meilleur prix"
          title={[k.totalSaving.formula, ...k.totalSaving.warnings].join(" · ")}
        />
        <Kpi
          label="Mercuriales à mettre à jour"
          value={String(k.stale)}
          tone={k.stale ? "warning" : undefined}
          hint="plus de 30 jours sans nouveau prix"
        />
      </div>

      <StatusTabs
        label="Vue du comparatif"
        active={vue}
        items={[
          {
            key: "fournisseurs",
            label: "Par fournisseur",
            count: data.suppliers.length,
            href: href({ vue: "fournisseurs" }),
          },
          { key: "produits", label: "Par produit", count: data.products.length, href: href({ vue: "produits" }) },
        ]}
      />

      {vue === "fournisseurs" ? (
        <VueFournisseurs data={data} logos={logos} />
      ) : (
        <VueProduits
          data={data}
          products={products}
          families={families}
          famille={famille}
          q={q}
          selection={scope.selection}
          page={page}
          pages={pages}
          href={href}
        />
      )}
    </>
  );
}

function Kpi({
  label,
  value,
  hint,
  estimate,
  tone,
  title,
}: {
  label: string;
  value: string | null;
  hint: string;
  estimate?: boolean;
  tone?: "warning";
  title?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs" title={title}>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        {label}
        {estimate && <Badge tone="warning">estimation</Badge>}
      </p>
      <p className={cn("num mt-1 text-2xl font-bold", tone === "warning" && "text-warning")}>
        {value ?? <span className="block text-base font-normal leading-tight text-muted">Donnée manquante</span>}
      </p>
      <p className="mt-0.5 text-xs text-muted">{hint}</p>
    </div>
  );
}
