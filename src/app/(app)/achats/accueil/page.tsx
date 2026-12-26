import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import {
  Check,
  ChefHat,
  ChevronRight,
  ClipboardList,
  Clock,
  LayoutDashboard,
  Send,
  ShoppingCart,
  Store,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { draftsToFinish, orderCounts } from "@/lib/services/purchasing/orders-lecture";
import { ordersToTransmit } from "@/lib/services/purchasing/order-mail";
import { countOpenInventories } from "@/lib/services/purchasing/stock";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { loadScope } from "../../scope-data";
import { budgetBoard, pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { budgetViews } from "@/components/purchasing/budget-views";
import { BudgetBar } from "@/components/purchasing/budget-bar";
import { ApprovalActions } from "@/components/purchasing/approval-actions";
import { COST_CENTER_LABELS } from "@/lib/purchasing/cost-centers";
import { formatEUR, Money } from "@/lib/finance";
import { expressDoneThisWeek } from "@/lib/services/purchasing/express-count";
import { catalogPricedCount } from "@/lib/services/steering/home-setup";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Achats et stocks" };
const today = () =>
  dateFr({ weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" })
    .format(new Date())
    .replace(/^./, (c) => c.toUpperCase());

/**
 * Accueil du module Achats (v0.196), pensé pour la tablette et le téléphone : la dernière activité, puis une grande tuile par
 * geste du quotidien (commander, réceptionner, compter, déclarer une perte) avec son compteur, puis l'administration.
 */
export default async function PurchasingHome({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const canStock = hasPermission(s.ctx, "stock.view");
  const central = isCentralPurchasing(s.user);
  const [counts, rec, drafts, refs, sups, priced] = await Promise.all([
    orderCounts(s.ctx, scope.establishmentIds),
    receptionsByDate(s.ctx, scope.establishmentIds),
    canStock ? countOpenInventories(s.ctx, scope.establishmentIds) : 0,
    supplierReferenceCounts(s.ctx),
    listSuppliers(s.ctx),
    // Prix saisis sur la fiche produit (sans mercuriale) : l'étape « Leurs prix » est faite (audit nouveau membre, 21/12).
    catalogPricedCount(s.ctx),
  ]);
  // Budgets par poste et commandes à valider (v0.401).
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  const [toApprove, boards, transmit, unfinished] = await Promise.all([
    pendingApprovals(s.ctx, scope.establishmentIds),
    Promise.all(scope.establishmentIds.slice(0, 6).map((e) => budgetBoard(s.ctx, e))),
    // Commandes validées qui ne sont pas parties chez le fournisseur (audit Achats AC-01, AC-02, v0.587).
    ordersToTransmit(s.ctx, scope.establishmentIds),
    // Brouillons avec au moins un produit (Jonas 19/12/2026) : un bon vide abandonné n'est plus compté.
    draftsToFinish(s.ctx, scope.establishmentIds),
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  // « À faire maintenant » (audit Achats A-02) : livraisons du jour et en retard. Plus de rappel « Commander <fournisseur> »
  // ni « Comme d'habitude » ici (Jonas 15/12/2026 : « on sait ce qu'on doit commander et quand »).
  const canOrder = hasPermission(s.ctx, "purchases.manage");
  // Lu dans les compteurs par statut : plus besoin de charger tout l'historique des commandes.
  const firstSent = counts.sent + counts.confirmed + counts.received + counts.cancelled > 0;
  const multi = scope.establishmentIds.length > 1;
  const now: { key: string; href: string; title: string; hint: string; icon: LucideIcon; tone?: "danger" }[] = [
    // Lecture seule : ni bon à transmettre ni brouillon à finir, la personne ne pourrait rien y faire (tour 130).
    ...(canOrder ? transmit : []).map((o) => ({
      key: `t-${o.id}`,
      href: `/achats/commandes/${o.id}`,
      icon: Send,
      title: `Transmettre à ${o.supplierName}`,
      hint: [o.state.kind === "echec" ? "e-mail non parti" : "aucun e-mail parti", multi ? o.establishmentName : null]
        .filter(Boolean)
        .join(" · "),
      tone: "danger" as const,
    })),
    ...rec.days
      .flatMap((d) => d.orders)
      .filter((o) => o.state === "aujourdhui" || o.state === "en_retard")
      .map((o) => ({
        key: `r-${o.id}`,
        href: `/achats/commandes/${o.id}#reception`,
        icon: Truck,
        title: `${canOrder ? "Recevoir" : "Livraison"} ${o.supplierName}`,
        hint: [o.state === "en_retard" ? "en retard" : "attendue aujourd'hui", multi ? o.establishmentName : null]
          .filter(Boolean)
          .join(" · "),
        ...(o.state === "en_retard" ? { tone: "danger" as const } : {}),
      })),
    // Brouillon pas envoyé : lien direct vers le bon (la tuile Commander ouvre le catalogue, où il ne se voit pas).
    ...(canOrder ? unfinished : []).slice(0, 3).map((o) => ({
      key: `d-${o.id}`,
      href: `/achats/commandes/${o.id}`,
      icon: ShoppingCart,
      title: `Finir la commande ${o.supplierName}`,
      hint: ["brouillon pas envoyé", multi ? (estName.get(o.establishmentId) ?? null) : null]
        .filter(Boolean)
        .join(" · "),
    })),
  ].slice(0, 8);
  // Inventaire express de la semaine (audit Achats A-21) : tant qu'il n'est pas fait, une ligne par établissement (3 au plus),
  // seulement une fois que des commandes sont passées (sinon il n'y a rien à compter).
  if (hasPermission(s.ctx, "stock.manage") && firstSent) {
    const ests = scope.establishmentIds.slice(0, 3);
    const done = await Promise.all(ests.map((e) => expressDoneThisWeek(s.ctx, e)));
    ests.forEach((e, i) => {
      if (!done[i])
        now.push({
          key: `x-${e}`,
          href: `/stocks/inventaires/express?e=${e}`,
          icon: ClipboardList,
          title: "Inventaire express",
          hint: ["cette semaine, 5 minutes", multi ? (estName.get(e) ?? null) : null].filter(Boolean).join(" · "),
        });
    });
  }
  const withBudget = boards.filter((b) => b.anyBudget);
  const waiting = rec.days.flatMap((d) => d.orders).filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const refTotal = [...refs.values()].reduce((a, r) => a + r.refs, 0);
  // Premier démarrage (audit ACHATS-001) : un compte neuf n'a ni fournisseur ni prix. Trois étapes, cochées toutes seules,
  // jusqu'à la première commande envoyée ; la carte disparaît ensuite.
  const canSetUp = hasPermission(s.ctx, "purchases.manage") && hasPermission(s.ctx, "stock.manage");
  const noPrices = sups.find((x) => !refs.get(x.id)?.refs);
  const start =
    canSetUp && !firstSent
      ? [
          {
            done: sups.length > 0,
            title: "Mes fournisseurs",
            links: [
              { href: "/fournisseurs/importer", label: "Importer" },
              { href: "/fournisseurs?nouveau=1#nouveau", label: "Ajouter" },
            ],
          },
          {
            done: refTotal + priced > 0,
            title: "Leurs prix",
            links: sups.length
              ? [{ href: `/fournisseurs/${(noPrices ?? sups[0]!).id}/tarifs`, label: "Photo ou fichier" }]
              : [],
          },
          {
            done: false,
            title: "1re commande",
            links: refTotal + priced > 0 ? [{ href: "/achats/catalogue", label: "Commander" }] : [],
          },
        ]
      : null;
  const tiles: { href: string; title: string; value: string; hint: string; icon: LucideIcon; alert?: boolean }[] = [
    ...(canOrder
      ? [
          {
            href: "/achats/catalogue",
            title: "Commander",
            value: unfinished.length ? String(unfinished.length) : "",
            hint: unfinished.length ? (unfinished.length > 1 ? "brouillons à finir" : "brouillon à finir") : "",
            icon: ShoppingCart,
          },
        ]
      : []),
    {
      href: "/achats/receptions",
      title: "Réceptions",
      value: waiting.length ? String(waiting.length) : "",
      hint: waiting.length ? (late ? `dont ${late} en retard` : "à recevoir") : "",
      icon: Truck,
      alert: late > 0,
    },
    ...(canStock
      ? [
          {
            href: "/stocks/inventaires",
            title: "Inventaire",
            value: drafts ? String(drafts) : "",
            hint: drafts ? "en cours" : "",
            icon: ClipboardList,
          },
        ]
      : []),
    ...(hasPermission(s.ctx, "recipes.view")
      ? [{ href: "/menus", title: "Fiches techniques", value: "", hint: "", icon: ChefHat }]
      : []),
  ];
  // Le reste du module, en deux entrées (audit Achats A-02) : chaque page y retrouve ses onglets.
  const more: { href: string; title: string; icon: LucideIcon }[] = central
    ? []
    : [
        { href: "/fournisseurs", title: "Fournisseurs et prix", icon: Store },
        { href: "/achats/tableau-de-bord", title: "Suivi", icon: LayoutDashboard },
      ];
  return (
    <div className="space-y-6" data-purchasing-home>
      <header>
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] sm:text-2xl">Achats</h1>
        <p className="mt-1 text-sm text-muted">{today()}</p>
      </header>
      {start && (
        <section
          aria-label="Démarrer"
          className="rounded-2xl border border-border bg-surface p-4"
          data-purchasing-start
        >
          <h2 className="text-lead font-semibold">Démarrer</h2>
          <ol className="mt-3 space-y-2">
            {start.map((st, i) => (
              <li
                key={st.title}
                className="flex flex-wrap items-center gap-3 rounded-xl px-1 py-1.5"
                data-start-step={i + 1}
                data-done={st.done || undefined}
              >
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${st.done ? "bg-success text-bg" : "bg-surface-2 text-muted"}`}
                >
                  {st.done ? <Check className="h-4 w-4" aria-label="Fait" /> : i + 1}
                </span>
                <span className={`min-w-0 flex-1 font-semibold ${st.done ? "text-muted line-through" : ""}`}>
                  {st.title}
                </span>
                {!st.done && st.links.length > 0 && (
                  <div className="flex gap-2 max-sm:w-full max-sm:pl-10">
                    {st.links.map((l) => (
                      <LienIci
                        key={l.href}
                        href={l.href}
                        className="inline-flex min-h-11 items-center rounded-btn bg-accent px-3 text-sm font-semibold text-white touch-manipulation"
                      >
                        {l.label}
                      </LienIci>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {now.length > 0 && (
        <section aria-label="À faire maintenant" className="space-y-2" data-home-now>
          <h2 className="text-lead font-semibold">À faire maintenant</h2>
          {now.map((t) => (
            <div
              key={t.key}
              className={`rounded-2xl border bg-surface shadow-xs ${t.tone ? "border-danger/40" : "border-border"}`}
            >
              <LienIci
                href={t.href}
                className="flex min-h-16 items-center gap-3 px-4 py-3 touch-manipulation"
                data-now-item
              >
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${t.tone ? "bg-danger/10 text-danger" : "bg-accent-soft text-accent"}`}
                >
                  <t.icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words font-semibold" title={t.title}>
                    {t.title}
                  </span>
                  {/* Tour 12 (v0.859) : un nom de restaurant de 80 caractères prenait 5 lignes ; 2 lignes au plus, texte
                      entier au survol. */}
                  <span
                    className={`flex items-start gap-1 text-sm ${t.tone ? "font-semibold text-danger" : "text-muted"}`}
                    title={t.hint}
                  >
                    <Clock className="mt-[0.2rem] h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="line-clamp-2 min-w-0 break-words">{t.hint}</span>
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
              </LienIci>
            </div>
          ))}
        </section>
      )}
      {toApprove.length > 0 && (
        <section aria-label="À valider" className="space-y-2" data-home-approvals>
          <h2 className="text-lead font-semibold">
            À valider <span className="num text-muted">{toApprove.length}</span>
          </h2>
          {toApprove.map((a) => (
            <div
              key={a.id}
              className="flex flex-col gap-3 rounded-2xl border border-warning/40 bg-warning/5 p-4 sm:flex-row sm:items-center"
              data-approval={a.id}
            >
              <Link href={`/achats/commandes/${a.id}`} className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {a.supplierName} · <span className="num">{formatEUR(Money.of(a.totalHt))}</span>
                </span>
                <span className="block truncate text-xs text-muted">
                  {[
                    a.costCenter ? COST_CENTER_LABELS[a.costCenter] : null,
                    a.requestedBy,
                    scope.establishments.length > 1 ? a.establishmentName : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Link>
              {canApprove && (
                <div className="sm:w-64">
                  <ApprovalActions orderId={a.id} compact />
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {withBudget.length > 0 && (
        <section
          aria-label="Budgets de la semaine"
          className="rounded-2xl border border-border bg-surface p-4 shadow-xs"
          data-home-budgets
        >
          {withBudget.map((b) => (
            <div key={b.establishmentId} className="space-y-3 [&+&]:mt-4">
              {withBudget.length > 1 && (
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {estName.get(b.establishmentId)}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {budgetViews(b)
                  .filter((v) => v.budget)
                  .map((v) => (
                    <BudgetBar key={v.costCenter} b={v} />
                  ))}
              </div>
            </div>
          ))}
        </section>
      )}
      <section aria-label="Gestes du quotidien" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <LienIci
            key={t.href}
            href={t.href}
            className="lift flex min-h-28 flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-4 touch-manipulation"
            data-home-tile={t.title}
          >
            <span className="flex items-start justify-between">
              <t.icon className="h-5 w-5 text-[var(--mod-achats)]" aria-hidden />
              <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
            </span>
            <span>
              <span className="block text-body font-semibold">{t.title}</span>
              {t.value && <span className="num block text-2xl font-semibold leading-tight">{t.value}</span>}
              <span className={`block text-xs ${t.alert ? "font-semibold text-danger" : "text-muted"}`}>{t.hint}</span>
            </span>
          </LienIci>
        ))}
      </section>
      {/* Une colonne sur téléphone (AP-17, audit applis v0.571) : « Fournisseurs et prix » était coupé à 390 px. */}
      {more.length > 0 && (
        <nav aria-label="Plus" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {more.map((t) => (
            <LienIci
              key={t.href}
              href={t.href}
              className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong touch-manipulation"
            >
              <t.icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1 text-sm font-semibold leading-tight">{t.title}</span>
              <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
            </LienIci>
          ))}
        </nav>
      )}
    </div>
  );
}
