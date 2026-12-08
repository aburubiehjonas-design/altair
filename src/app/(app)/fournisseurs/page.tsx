import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Plus, Search, Truck, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSuppliers } from "@/lib/services/purchases";
import { D, Money, formatEUR } from "@/lib/finance";
import { WEEKDAYS, normalizeDays } from "@/lib/purchasing/order-day";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { SupplierForm } from "./supplier-form";
import { supplierRatings } from "@/lib/services/supplier-rating";
import { listEstablishments } from "@/lib/services/structure";
import { suppliersWithLogo, supplierReferenceCounts } from "@/lib/services/supplier-directory";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { todayParis } from "@/lib/web/scope";
import { cn } from "@/components/ui/cn";
import { platformPurchasingRole, supplierHiddenRestaurants } from "@/lib/services/platform-catalog";
import { OfferHiddenRestaurants } from "@/components/purchasing/offer-hidden-restaurants";

export const metadata: Metadata = { title: "Fournisseurs" };

/** « J/J+1 · 14 h » : délai entre la commande et la livraison, et heure limite. */
const rhythm = (lead: number | null, cutoff: string | null) => {
  const l = Math.max(0, lead ?? 1);
  return `${l === 0 ? "Jour même" : `J+${l}`}${cutoff ? ` · avant ${cutoff.replace(":", " h ")}`.replace(/ h 00$/, " h") : ""}`;
};

type SupplierRow = Awaited<ReturnType<typeof listSuppliers>>[number];
const SECTIONS = [{ key: "cuisine", label: "Cuisine" }, { key: "boisson", label: "Boisson" }, { key: "divers", label: "Divers" }] as const;
/** Pôle du planning d'après la catégorie du fournisseur : alimentaire → Cuisine, boissons → Boisson, le reste → Divers. */
const sectionOf = (x: SupplierRow) => (x.defaultCategory === "food" ? "cuisine" : x.defaultCategory === "beverage" ? "boisson" : "divers");
function planningSections(list: SupplierRow[]) {
  return SECTIONS.map((sec) => {
    const rows = list.filter((x) => sectionOf(x) === sec.key);
    const fams = new Map<string, SupplierRow[]>();
    for (const x of rows) { const f = x.family?.trim() || "Famille non renseignée"; fams.set(f, [...(fams.get(f) ?? []), x]); }
    const families = [...fams].sort(([a], [b]) => (a === "Famille non renseignée" ? 1 : b === "Famille non renseignée" ? -1 : a.localeCompare(b, "fr"))).map(([label, r]) => ({ label, rows: r }));
    return { ...sec, count: rows.length, families };
  }).filter((s) => s.count > 0);
}

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ archives?: string; vue?: string; q?: string; nouveau?: string }> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const showArchived = sp.archives === "1";
  const view = sp.vue === "planning" ? "planning" : "panel";
  const q = (sp.q ?? "").trim().toLowerCase();
  const [all, logos, refs, ratings] = await Promise.all([
    listSuppliers(s.ctx, { includeArchived: showArchived }), suppliersWithLogo(s.ctx), supplierReferenceCounts(s.ctx),
    listEstablishments(s.ctx).then((e) => supplierRatings(s.ctx, e.map((r) => r.e.id), todayParis())),
  ]);
  const suppliers = q ? all.filter((x) => `${x.name} ${x.city ?? ""} ${x.siret ?? ""}`.toLowerCase().includes(q)) : all;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  // Masquer par restaurant (v0.288) : pour un fournisseur venu de la Base Achats, l'administration choisit les restaurants concernés.
  const baseIds = view === "panel" && canManage ? suppliers.map((x) => x.platformSupplierId).filter((x): x is string => !!x) : [];
  const perRestaurant = baseIds.length && (await platformPurchasingRole(s.user.id)) ? await supplierHiddenRestaurants(s.user.id, baseIds) : null;
  const todayW = (() => { const d = new Date(`${todayParis()}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; })();
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Fournisseurs"
        actions={canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/fournisseurs/importer" data-suppliers-import className={buttonClass("secondary", "sm") + " h-10"}><Upload className="h-4 w-4" /> Importer</Link>
            <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " h-10"}><Plus className="h-4 w-4" /> Nouveau fournisseur</Link>
          </div>
        ) : undefined} />
      <StatusTabs label="Vue" active={view} items={[
        { key: "panel", label: "Les fournisseurs", count: all.length, href: "/fournisseurs" },
        { key: "planning", label: "Le planning", href: "/fournisseurs?vue=planning" },
      ]} />
      {canManage && sp.nouveau === "1" && (
        <Card className="mb-6" id="nouveau">
          <CardTitle action={<Link href="/fournisseurs" className="text-xs text-muted hover:text-fg">Fermer</Link>}>Nouveau fournisseur</CardTitle>
          <SupplierForm />
        </Card>
      )}
      {view === "panel" && (
        <form method="get" className="mb-5 flex flex-wrap items-center gap-3" role="search" aria-label="Rechercher un fournisseur">
          <label className="relative min-w-60 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <span className="sr-only">Rechercher un fournisseur</span>
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Rechercher un fournisseur" className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted" />
          </label>
          <Link href={showArchived ? "/fournisseurs" : "/fournisseurs?archives=1"} className="text-xs text-muted hover:text-fg">{showArchived ? "Masquer les archivés" : "Afficher les archivés"}</Link>
        </form>
      )}
      {!suppliers.length ? <EmptyState title="Aucun fournisseur" action={canManage ? <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("secondary", "sm")}>Créer un fournisseur</Link> : undefined}>Tapez son nom : ALTAIR retrouve son SIRET et son adresse dans l&apos;annuaire des entreprises.</EmptyState>
        : view === "panel" ? (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-supplier-panel>
            {suppliers.map((x) => {
              const r = refs.get(x.id);
              return (
                <li key={x.id} className="relative">
                  <Link href={`/fournisseurs/${x.id}`} className={cn("flex h-full items-start gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong touch-manipulation", perRestaurant && x.platformSupplierId && "pb-9")} data-supplier-card={x.name}>
                    <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="lg" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold leading-snug">{x.name}{x.archivedAt && <Badge className="ml-2">Archivé</Badge>}</p>
                      <p className="mt-0.5 truncate text-xs text-muted">{[x.city, x.email].filter(Boolean).join(" · ") || "Coordonnées à compléter"}</p>
                      <p className="mt-2 text-xs">{r ? <span className="text-accent">{r.refs} référence{r.refs > 1 ? "s" : ""} disponible{r.refs > 1 ? "s" : ""}</span> : <span className="text-muted">Pas encore de mercuriale</span>}</p>
                      <div className="mt-2"><SupplierScoreBadge rating={ratings.get(x.id)} /></div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                  {perRestaurant && x.platformSupplierId && (
                    <div className="absolute bottom-3 right-4">
                      <OfferHiddenRestaurants kind="supplier" offerId={x.platformSupplierId} clients={perRestaurant.clients} hidden={perRestaurant.hiddenBySupplier.get(x.platformSupplierId) ?? []} label={x.name} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="space-y-6" data-supplier-planning>
            <p className="text-xs text-muted">Quand commander, avant quelle heure, et quand c&apos;est livré (heure de Paris). « J+1 » : commande la veille de la livraison. Le franco est le minimum de commande. Regroupé par pôle puis par famille (fiche du fournisseur).</p>
            {planningSections(suppliers.filter((x) => !x.archivedAt)).map((sec) => (
              <section key={sec.key} data-planning-section={sec.key}>
                <div className="mb-2 flex items-end justify-between gap-3">
                  <h2 className="text-lg font-semibold">{sec.label}</h2>
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted">{sec.count} fournisseur{sec.count > 1 ? "s" : ""}</span>
                </div>
                <div className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead><tr className="bg-side-bg text-left text-[11px] uppercase tracking-wider text-white">
                      <th className="px-4 py-3">Fournisseur</th><th className="px-3 py-3">Commande</th><th className="px-3 py-3">Franco</th><th className="px-3 py-3">Cas particulier</th>
                      {WEEKDAYS.map((d) => <th key={d.n} className={cn("w-16 px-1 py-3 text-center", d.n === todayW && "underline decoration-2 underline-offset-4")}>{d.short}</th>)}
                    </tr></thead>
                    {sec.families.map((fam) => (
                      <tbody key={fam.label}>
                        <tr className="bg-surface-2"><td colSpan={4 + WEEKDAYS.length} className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg/80">
                          <span className="flex justify-between"><span>{fam.label}</span><span className="text-muted">{fam.rows.length}</span></span>
                        </td></tr>
                        {fam.rows.map((x) => {
                          const days = normalizeDays(x.deliveryDays);
                          return (
                            <tr key={x.id} className="border-t border-border" data-planning-row={x.name}>
                              <td className="px-4 py-2.5"><Link href={`/fournisseurs/${x.id}`} className="flex items-center gap-2 font-medium text-accent hover:underline"><SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="sm" />{x.name}</Link></td>
                              <td className="num whitespace-nowrap px-3 py-2.5 font-medium">{rhythm(x.leadTimeDays, x.orderCutoff)}</td>
                              <td className="num whitespace-nowrap px-3 py-2.5">{x.minOrderHt && new D(x.minOrderHt).gt(0) ? `${formatEUR(Money.of(x.minOrderHt))} HT` : <span className="text-muted">Sans franco</span>}</td>
                              <td className="max-w-64 px-3 py-2.5 text-xs font-medium text-danger">{x.orderNote ?? ""}</td>
                              {WEEKDAYS.map((d) => {
                                const on = !days.length || days.includes(d.n);
                                return <td key={d.n} className={cn("px-1 py-2.5 text-center", on ? "bg-success/5" : "bg-surface-2/60", d.n === todayW && "bg-accent-soft/40")}>
                                  {on ? <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success" title={days.length ? "Jour de livraison" : "Jours non renseignés : tous les jours"}><Truck className="h-3 w-3" aria-hidden />LIV</span> : null}
                                </td>;
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    ))}
                  </table>
                </div>
              </section>
            ))}
          </div>
        )}
    </>
  );
}
