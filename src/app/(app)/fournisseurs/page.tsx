import { francoLabel, francoOf } from "@/lib/purchasing/franco";
import { searchRank } from "@/lib/purchasing/product-search";
import { LiveSearchInput } from "@/components/purchasing/live-search";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Phone, Plus, Search, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSupplierFamilies, listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { NO_FAMILY, groupByFamily } from "@/lib/purchasing/supplier-families";
import { WEEKDAYS, normalizeDays } from "@/lib/purchasing/order-day";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { SupplierForm } from "./supplier-form";
import { PlanningRowCells } from "./planning-days";
import { SupplierSelectList } from "./supplier-select";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { listEstablishments } from "@/lib/services/account/structure";
import { suppliersWithLogo, supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { todayParis } from "@/lib/web/scope";
import { cn } from "@/components/ui/cn";
import { platformPurchasingRole, supplierHiddenRestaurants } from "@/lib/services/platform/platform-catalog";
import { OfferHiddenRestaurants } from "@/components/purchasing/offer-hidden-restaurants";
import { formatPhone } from "@/lib/contact";
import { param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Fournisseurs" };

/** « J/J+1 · 14 h » : délai entre la commande et la livraison, et heure limite. */
const rhythm = (lead: number | null, cutoff: string | null) => {
  const l = Math.max(0, lead ?? 1);
  return `${l === 0 ? "Jour même" : `J+${l}`}${cutoff ? ` · avant ${cutoff.replace(":", " h ")}`.replace(/ h 00$/, " h") : ""}`;
};

type SupplierRow = Awaited<ReturnType<typeof listSuppliers>>[number];
const SECTIONS = [
  { key: "cuisine", label: "Cuisine" },
  { key: "boisson", label: "Boisson" },
  { key: "divers", label: "Divers" },
] as const;
/** Pôle du planning d'après la catégorie du fournisseur : alimentaire → Cuisine, boissons → Boisson, le reste → Divers. */
const sectionOf = (x: SupplierRow) =>
  x.defaultCategory === "food" ? "cuisine" : x.defaultCategory === "beverage" ? "boisson" : "divers";
function planningSections(list: SupplierRow[]) {
  return SECTIONS.map((sec) => {
    const rows = list.filter((x) => sectionOf(x) === sec.key);
    const fams = new Map<string, SupplierRow[]>();
    for (const x of rows) {
      const f = x.family?.trim() || "Famille non renseignée";
      fams.set(f, [...(fams.get(f) ?? []), x]);
    }
    const families = [...fams]
      .sort(([a], [b]) =>
        a === "Famille non renseignée" ? 1 : b === "Famille non renseignée" ? -1 : a.localeCompare(b, "fr"),
      )
      .map(([label, r]) => ({ label, rows: r }));
    return { ...sec, count: rows.length, families };
  }).filter((s) => s.count > 0);
}

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // Tour 15 (v0.872) : « ?q=a&q=b » donnait un tableau et « .trim() » plantait ; un seul texte par paramètre.
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, param(v) || undefined])) as {
    archives?: string;
    vue?: string;
    q?: string;
    nouveau?: string;
    famille?: string;
  };
  const showArchived = sp.archives === "1";
  const view = sp.vue === "planning" ? "planning" : "panel";
  const q = (sp.q ?? "").trim();
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const [all, logos, refs, ratings, families] = await Promise.all([
    listSuppliers(s.ctx, { includeArchived: showArchived }),
    suppliersWithLogo(s.ctx),
    supplierReferenceCounts(s.ctx),
    listEstablishments(s.ctx).then((e) =>
      supplierRatings(
        s.ctx,
        e.map((r) => r.e.id),
        todayParis(),
      ),
    ),
    canManage ? listSupplierFamilies(s.ctx) : Promise.resolve([] as string[]),
  ]);
  // Recherche par début de mot, comme Commander (« B » → noms avec un mot en B) ; ceux dont le nom commence par la saisie d'abord.
  const searched = q
    ? all
        .map((x) => ({
          x,
          r: searchRank(x.name, `${x.city ?? ""} ${x.siret ?? ""} ${x.family ?? ""} ${x.contactName ?? ""}`, q),
        }))
        .filter((v) => v.r !== null)
        .sort((a, b) => a.r! - b.r!)
        .map((v) => v.x)
    : all;
  // Familles (v0.362) : pastilles pour n'afficher qu'une famille, puis sections repliables.
  const byFamily = groupByFamily(searched);
  const famille = view === "panel" && sp.famille && byFamily.some((g) => g.family === sp.famille) ? sp.famille : null;
  const suppliers = famille ? searched.filter((x) => (x.family?.trim() || NO_FAMILY) === famille) : searched;
  const famHref = (f: string | null, archives = showArchived) => {
    const u = new URLSearchParams();
    if (sp.q) u.set("q", sp.q);
    if (archives) u.set("archives", "1");
    if (f) u.set("famille", f);
    const qs = u.toString();
    return qs ? `/fournisseurs?${qs}` : "/fournisseurs";
  };
  // Masquer par restaurant (v0.288) : pour un fournisseur venu de la Base Achats, l'administration choisit les restaurants concernés.
  const baseIds =
    view === "panel" && canManage ? suppliers.map((x) => x.platformSupplierId).filter((x): x is string => !!x) : [];
  const perRestaurant =
    baseIds.length && (await platformPurchasingRole(s.user.id))
      ? await supplierHiddenRestaurants(s.user.id, baseIds)
      : null;
  const todayW = (() => {
    const d = new Date(`${todayParis()}T12:00:00Z`).getUTCDay();
    return d === 0 ? 7 : d;
  })();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Fournisseurs"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              {all.some((x) => !x.archivedAt && !x.deletedAt) && (
                // v0.517 : un fichier .zip à importer dans un autre établissement (nouveau restaurant du groupe).
                <a
                  href="/fournisseurs/exporter"
                  download
                  data-suppliers-export
                  title="Fiches, planning, logos, produits et prix, pour un autre établissement"
                  className={buttonClass("secondary", "sm") + " h-10"}
                >
                  <Download className="h-4 w-4" /> Exporter
                </a>
              )}
              <Link
                href="/fournisseurs/importer"
                data-suppliers-import
                className={buttonClass("secondary", "sm") + " h-10"}
              >
                <Upload className="h-4 w-4" /> Importer
              </Link>
              <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " h-10"}>
                <Plus className="h-4 w-4" /> Nouveau fournisseur
              </Link>
            </div>
          ) : undefined
        }
      />
      <StatusTabs
        label="Vue"
        active={view}
        items={[
          { key: "panel", label: "Les fournisseurs", count: all.length, href: "/fournisseurs" },
          { key: "planning", label: "Le planning", href: "/fournisseurs?vue=planning" },
        ]}
      />
      {canManage && sp.nouveau === "1" && (
        <Card className="mb-6" id="nouveau">
          <CardTitle
            action={
              <Link href="/fournisseurs" className="text-xs text-muted hover:text-fg">
                Fermer
              </Link>
            }
          >
            Nouveau fournisseur
          </CardTitle>
          <SupplierForm families={families} />
        </Card>
      )}
      {view === "panel" && (
        <form
          method="get"
          className="flex flex-wrap items-center gap-x-3 sm:mb-5"
          role="search"
          aria-label="Rechercher un fournisseur"
        >
          <label className="relative min-w-60 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <span className="sr-only">Rechercher un fournisseur</span>
            <LiveSearchInput
              label="Rechercher un fournisseur"
              placeholder="Rechercher un fournisseur"
              className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted"
            />
          </label>
          {famille && <input type="hidden" name="famille" value={famille} />}
          {showArchived && <input type="hidden" name="archives" value="1" />}
          <Link href={famHref(famille, !showArchived)} className="text-xs text-muted hover:text-fg">
            {showArchived ? "Masquer les archivés" : "Afficher les archivés"}
          </Link>
        </form>
      )}
      {view === "panel" && byFamily.length > 1 && (
        <nav aria-label="Familles" className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1" data-family-chips>
          {[
            { family: null as string | null, n: searched.length },
            ...byFamily.map((g) => ({ family: g.family as string | null, n: g.rows.length })),
          ].map((c) => {
            const on = c.family === famille;
            return (
              <Link
                key={c.family ?? "*"}
                href={famHref(c.family)}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation",
                  on
                    ? "border-accent bg-accent text-white"
                    : "border-border bg-surface text-fg hover:border-border-strong",
                )}
              >
                {c.family ?? "Toutes"}
                <span className={cn("text-xs", on ? "text-white/80" : "text-muted")}>{c.n}</span>
              </Link>
            );
          })}
        </nav>
      )}
      {!suppliers.length ? (
        <EmptyState
          title="Aucun fournisseur"
          action={
            canManage ? (
              <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("secondary", "sm")}>
                Créer un fournisseur
              </Link>
            ) : undefined
          }
        >
          Tapez son nom : ALTAIR retrouve son SIRET et son adresse dans l&apos;annuaire des entreprises.
        </EmptyState>
      ) : view === "panel" ? (
        <SupplierSelectList
          canManage={canManage}
          families={families}
          groups={groupByFamily(suppliers).map((g) => ({
            family: g.family,
            items: g.rows.map((x) => {
              const r = refs.get(x.id);
              // Aucun jour coché = livre tous les jours (même règle que Commander et le planning).
              const days = normalizeDays(x.deliveryDays).length ? normalizeDays(x.deliveryDays) : [1, 2, 3, 4, 5, 6, 7];
              const fr = francoOf(x),
                franco = fr ? francoLabel(fr).replace(/ HT$/, "") : "Sans franco";
              return {
                id: x.id,
                name: x.name,
                card: (
                  <>
                    <Link
                      href={`/fournisseurs/${x.id}`}
                      className={cn(
                        "flex h-full gap-2.5 rounded-xl border border-border bg-surface p-3 shadow-xs hover:border-border-strong touch-manipulation",
                        perRestaurant && x.platformSupplierId && "pb-9",
                      )}
                      data-supplier-card={x.name}
                    >
                      <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="md" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="line-clamp-2 pr-6 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
                          {x.name}
                          {x.archivedAt && <Badge className="ml-2">Archivé</Badge>}
                        </p>
                        <p className="flex min-w-0 items-center gap-1 truncate text-xs text-muted">
                          {x.phone && <Phone className="h-3 w-3 shrink-0" aria-hidden />}
                          <span className="truncate">
                            {[formatPhone(x.phone), x.contactName, x.city].filter(Boolean).join(" · ") ||
                              "Coordonnées à compléter"}
                          </span>
                        </p>
                        <p className="num text-xs text-muted" data-supplier-terms>
                          {rhythm(x.leadTimeDays, x.orderCutoff)} · {franco}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <span
                            className="flex gap-0.5"
                            aria-label={`Livre : ${
                              days.length === 7
                                ? "tous les jours"
                                : WEEKDAYS.filter((d) => days.includes(d.n))
                                    .map((d) => d.short)
                                    .join(", ")
                            }`}
                            data-supplier-days
                          >
                            {WEEKDAYS.map((d) => (
                              <span
                                key={d.n}
                                aria-hidden
                                className={cn(
                                  "grid h-[18px] w-[18px] place-items-center rounded text-xs font-semibold",
                                  days.includes(d.n) ? "bg-accent-soft text-accent" : "text-muted/60",
                                )}
                              >
                                {d.short.charAt(0)}
                              </span>
                            ))}
                          </span>
                          <span className="shrink-0 text-xs">
                            {r ? (
                              <span className="text-accent">{r.refs} réf.</span>
                            ) : (
                              <span className="text-muted">Sans mercuriale</span>
                            )}
                          </span>
                        </div>
                        {/* Note fournisseur seulement quand elle existe : la carte reste courte (détail et « Donnée manquante » sur la fiche). */}
                        {ratings.get(x.id)?.score && (
                          <div className="pt-0.5">
                            <SupplierScoreBadge rating={ratings.get(x.id)} />
                          </div>
                        )}
                      </div>
                    </Link>
                    {perRestaurant && x.platformSupplierId && (
                      <div className="absolute bottom-3 right-4">
                        <OfferHiddenRestaurants
                          kind="supplier"
                          offerId={x.platformSupplierId}
                          clients={perRestaurant.clients}
                          hidden={perRestaurant.hiddenBySupplier.get(x.platformSupplierId) ?? []}
                          label={x.name}
                        />
                      </div>
                    )}
                  </>
                ),
              };
            }),
          }))}
        />
      ) : (
        <div className="space-y-6" data-supplier-planning>
          <p className="text-xs text-muted">
            Quand commander et quand c&apos;est livré. « J+1 » : commande la veille de la livraison.
            <span className="hidden lg:inline">
              {canManage ? " Chaque changement est enregistré tout de suite. « Cde » : jour où commander." : ""}
            </span>
            <span className="xl:hidden">{canManage ? " Touchez un fournisseur pour changer ses jours." : ""}</span>
          </p>
          {planningSections(suppliers.filter((x) => !x.archivedAt)).map((sec) => (
            <section key={sec.key} data-planning-section={sec.key}>
              <div className="mb-2 flex items-end justify-between gap-3">
                <h2 className="text-lg font-semibold">{sec.label}</h2>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {sec.count} fournisseur{sec.count > 1 ? "s" : ""}
                </span>
              </div>
              {/* A-11 (audit Achats 14/12) : sur téléphone, un fournisseur à la fois (sa fiche), plus de tableau de 96 champs. */}
              <ul
                className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-xs xl:hidden"
                data-planning-phone
              >
                {sec.families
                  .flatMap((fam) => fam.rows)
                  .map((x) => {
                    const days = normalizeDays(x.deliveryDays);
                    const fr = francoOf(x);
                    return (
                      <li key={x.id}>
                        <Link
                          href={`/fournisseurs/${x.id}${canManage ? "?modifier=1#modifier" : ""}`}
                          className="flex min-h-14 items-center gap-3 px-4 py-3 touch-manipulation hover:bg-surface-2"
                          data-planning-card={x.name}
                        >
                          <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold">{x.name}</span>
                            <span className="block text-xs text-muted">
                              {rhythm(x.leadTimeDays, x.orderCutoff)}
                              {fr ? ` · franco ${francoLabel(fr).replace(/ HT$/, "")}` : ""}
                            </span>
                            <span
                              className="mt-1 flex gap-1"
                              aria-label={`Livré : ${
                                days.length
                                  ? WEEKDAYS.filter((d) => days.includes(d.n))
                                      .map((d) => d.label)
                                      .join(", ")
                                  : "tous les jours"
                              }`}
                            >
                              {WEEKDAYS.map((d) => (
                                <span
                                  key={d.n}
                                  aria-hidden
                                  className={cn(
                                    "grid h-6 w-7 place-items-center rounded-md text-xs font-semibold",
                                    !days.length || days.includes(d.n)
                                      ? "bg-success text-white"
                                      : "bg-surface-2 text-muted",
                                    d.n === todayW && "ring-2 ring-accent/40",
                                  )}
                                >
                                  {d.short.slice(0, 2)}
                                </span>
                              ))}
                            </span>
                            {x.orderNote && (
                              <span className="mt-1 block text-xs font-medium text-danger">{x.orderNote}</span>
                            )}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
              </ul>
              {/* Grille à 7 jours dès 1 280 px : sur iPad en paysage (≈ 800 px utiles), les jours sortaient de l'écran ; la liste
                  ci-dessus (même contenu) s'affiche à la place (audit 23/12, tour 9). */}
              <div className="hidden overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs xl:block">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="bg-side text-left text-xs uppercase tracking-wider text-white">
                      <th className="px-4 py-3">Fournisseur</th>
                      <th className="px-3 py-3">Commande</th>
                      <th className="px-3 py-3">Franco</th>
                      <th className="px-3 py-3">Cas particulier</th>
                      {WEEKDAYS.map((d) => (
                        <th
                          key={d.n}
                          className={cn(
                            "w-16 px-1 py-3 text-center",
                            d.n === todayW && "underline decoration-2 underline-offset-4",
                          )}
                        >
                          {d.short}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {sec.families.map((fam) => (
                    <tbody key={fam.label}>
                      <tr className="bg-surface-2">
                        <td
                          colSpan={4 + WEEKDAYS.length}
                          className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted"
                        >
                          <span className="flex justify-between">
                            <span>{fam.label}</span>
                            <span className="text-muted">{fam.rows.length}</span>
                          </span>
                        </td>
                      </tr>
                      {fam.rows.map((x) => {
                        const days = normalizeDays(x.deliveryDays);
                        return (
                          <tr key={x.id} className="border-t border-border" data-planning-row={x.name}>
                            <td className="px-4 py-2.5">
                              <Link
                                href={`/fournisseurs/${x.id}`}
                                className="flex items-center gap-2 font-medium text-accent hover:underline"
                              >
                                <SupplierAvatar id={x.id} name={x.name} logo={logos.get(x.id) ?? null} size="sm" />
                                {x.name}
                              </Link>
                            </td>
                            <PlanningRowCells
                              supplierId={x.id}
                              supplierName={x.name}
                              initialDays={days}
                              initialLeadTimeDays={x.leadTimeDays}
                              initialCutoff={x.orderCutoff}
                              initialFranco={francoOf(x)}
                              orderNote={x.orderNote}
                              todayW={todayW}
                              canEdit={canManage}
                            />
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
