import { trouve } from "@/lib/format/sans-accent";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin, listPlatformOrganizations } from "@/lib/services/platform/platform";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { founderSummary } from "@/lib/platform/founder-summary";
import {
  CLIENT_FILTERS,
  countClientFilters,
  matchesClientFilter,
  parseClientFilter,
} from "@/lib/platform/client-filters";
import { Badge, Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { pluriel } from "@/lib/format/pluriel";
import { LAUNCH_PLACES, OFFER_LABEL, placesLeft, priceLabel } from "@/lib/billing/pricing";
import { isLive } from "@/lib/billing/state";
import { countRealAccounts } from "@/lib/services/billing/offer";
import { billingOverview } from "@/lib/services/billing/billing-admin";
import { AssistButton } from "./assist-button";
import { dateFr, dateTimeFr, iconButton } from "./tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR");
export const dynamic = "force-dynamic";

const HEALTH: Record<CheckStatus, { tone: "success" | "warning" | "danger" | "neutral"; label: string }> = {
  ok: { tone: "success", label: "Tout va bien" },
  attention: { tone: "warning", label: "À surveiller" },
  panne: { tone: "danger", label: "En panne" },
  inconnu: { tone: "neutral", label: "Non mesuré" },
};

const CLIENTS_PER_PAGE = 50;

type Org = Awaited<ReturnType<typeof listPlatformOrganizations>>[number];

/**
 * Admin ALTAIR › Clients (refonte v0.660) : en tête les chiffres du fondateur (ALTAIR seulement, AD-16), puis la liste des
 * clients avec recherche et filtres (Actifs, Nouveaux, Suspendus, Suppression prévue), 50 par page (AA-13). Informations de
 * compte seulement ; pour aider un restaurant, « Se connecter » avec un motif obligatoire.
 */
export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; filtre?: string }>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const filter = parseClientFilter(sp.filtre);
  const [all, settings, health, accounts, money] = await Promise.all([
    listPlatformOrganizations(s.user.id),
    getPlatformSettings(),
    systemChecks(s.user.id)
      .then(overall)
      .catch((): CheckStatus => "inconnu"),
    countRealAccounts(),
    billingOverview(s.user.id),
  ]);
  // Recherche par nom, e-mail du propriétaire, ville ou groupe (AD-10), puis filtre.
  const searched = q
    ? all.filter((o) => [o.name, o.ownerEmail ?? "", ...o.cities, ...o.groups].some((v) => trouve(v, q)))
    : all;
  const counts = countClientFilters(searched);
  const found = searched.filter((o) => matchesClientFilter(o, filter));
  const pages = Math.max(1, Math.ceil(found.length / CLIENTS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1));
  const orgs = found.slice((page - 1) * CLIENTS_PER_PAGE, page * CLIENTS_PER_PAGE);
  const href = (p: { filtre?: string; page?: number }) => {
    const u = new URLSearchParams();
    if (q) u.set("q", sp.q ?? "");
    const f = p.filtre ?? filter;
    if (f !== "tous") u.set("filtre", f);
    if (p.page && p.page > 1) u.set("page", String(p.page));
    const str = u.toString();
    return str ? `/plateforme?${str}` : "/plateforme";
  };
  // Accueil du fondateur (AD-16) : vrais restaurants seulement, ni le compte de démonstration ni le compte ALTAIR.
  const sum = founderSummary(all);
  const stats: { label: string; value: ReactNode; hint?: string; href?: string }[] = [
    {
      label: "Restaurants inscrits",
      value: sum.restaurants,
      hint: [
        pluriel(sum.establishments, "établissement"),
        sum.suspended ? `${sum.suspended} suspendu${sum.suspended > 1 ? "s" : ""}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    },
    { label: "Nouveaux cette semaine", value: sum.newThisWeek, href: href({ filtre: "nouveaux" }) },
    {
      label: "Santé du site",
      value: <Badge tone={HEALTH[health].tone}>{HEALTH[health].label}</Badge>,
      href: "/plateforme/site",
    },
    {
      label: "Inscriptions",
      value: settings.signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>,
      href: "/plateforme/site",
    },
    {
      label: "Places de lancement",
      value: `${placesLeft(accounts)} sur ${LAUNCH_PLACES}`,
      hint: "le nombre affiché sur le site",
      href: "/plateforme/site",
    },
    {
      label: "Abonnements payés",
      value: `${priceLabel(money.monthlyHt)} HT par mois`,
      hint: [
        pluriel(money.paying, "abonné"),
        money.waiting ? `${money.waiting} en période gratuite` : "",
        money.lastCheck ? `vérifié avec Stripe le ${dateFr(money.lastCheck)}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    },
    ...(money.toCheck.length
      ? [
          {
            label: "Paiements à vérifier",
            value: <Badge tone="danger">{money.toCheck.length}</Badge>,
            hint: money.toCheck
              .slice(0, 3)
              .map((x) => x.name)
              .join(", "),
            href: `/plateforme/${money.toCheck[0]!.id}`,
          },
        ]
      : []),
  ];
  const canAssist = (o: Org) => !o.suspendedAt && !o.hasPlatformAdmin;
  const modules = (o: Org) => o.modulePacks.filter(isPackCode).map((p) => PACK_LABEL[p]);
  const owes = (o: Org) => !!o.billing?.owes;
  const offer = (o: Org) =>
    !o.billing
      ? null
      : isLive(o.billing.status)
        ? owes(o)
          ? "Paiement à régler"
          : "Abonné"
        : owes(o)
          ? "Facture impayée"
          : `${OFFER_LABEL[o.billing.offer]} jusqu'au ${dateFr(o.billing.freeUntil)}`;
  const badges = (o: Org) => (
    <>
      {offer(o) && <Badge tone={owes(o) ? "danger" : "accent"}>{offer(o)}</Badge>}
      {o.kind !== "production" && (
        <Badge tone={o.kind === "test" ? "info" : "demo"}>{o.kind === "test" ? "ALTAIR" : "Démo"}</Badge>
      )}
      {o.closureRequestedAt ? (
        <Badge tone="danger">Suppression prévue</Badge>
      ) : o.suspendedAt ? (
        <Badge tone="danger">Suspendu</Badge>
      ) : null}
    </>
  );
  const where = (o: Org) =>
    [o.cities.join(", "), pluriel(o.establishments, "établissement")].filter(Boolean).join(" · ");
  const moduleChips = (o: Org) =>
    modules(o).length ? (
      <span className="flex flex-wrap gap-1">
        {modules(o).map((m) => (
          <span key={m} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
            {m}
          </span>
        ))}
      </span>
    ) : (
      <span className="text-muted">—</span>
    );
  return (
    <>
      <section aria-label="ALTAIR en chiffres" className="mb-6" data-founder-summary>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {stats.map((x) => {
            const body = (
              <>
                <p className="text-xs text-muted">{x.label}</p>
                <div className="num mt-0.5 text-2xl font-semibold text-fg">{x.value}</div>
                {x.hint && <p className="mt-0.5 text-xs text-muted">{x.hint}</p>}
              </>
            );
            const cls = "block rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3";
            return x.href ? (
              <Link key={x.label} href={x.href} className={`${cls} hover:border-accent`}>
                {body}
              </Link>
            ) : (
              <div key={x.label} className={cls}>
                {body}
              </div>
            );
          })}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm text-muted" data-founder-modules>
          <span className="font-medium text-fg">Modules choisis :</span>
          {sum.modules.length
            ? sum.modules.map((m) => (
                <span key={m.code} className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs">
                  {m.label} <span className="num font-semibold text-fg">{m.count}</span>
                </span>
              ))
            : "aucun pour l'instant"}
        </p>
      </section>

      <form method="get" className="mb-3 flex items-center gap-2" role="search">
        <label htmlFor="pf-q" className="sr-only">
          Rechercher un client
        </label>
        <div className="flex h-11 flex-1 items-center gap-2 rounded-btn border border-border bg-surface px-3 focus-within:border-accent">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            id="pf-q"
            name="q"
            type="search"
            defaultValue={sp.q ?? ""}
            placeholder="Rechercher un client (nom, e-mail, ville, groupe)"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </div>
        {filter !== "tous" && <input type="hidden" name="filtre" value={filter} />}
      </form>
      <FilterChips
        label="Filtrer les clients"
        active={filter}
        items={CLIENT_FILTERS.map((f) => ({
          key: f.key,
          label: f.label,
          count: counts[f.key],
          href: href({ filtre: f.key }),
        }))}
      />

      {orgs.length === 0 ? (
        <EmptyState title={q || filter !== "tous" ? "Aucun client ne correspond" : "Aucun client"}>
          {q || filter !== "tous" ? (
            <Link href="/plateforme" className="text-accent hover:underline">
              Voir tous les clients
            </Link>
          ) : null}
        </EmptyState>
      ) : (
        <Card className="p-0 sm:p-0">
          {/* Téléphone (AD-09) : une carte par client, nom sur toute la largeur, boutons dessous. */}
          <ul className="divide-y divide-border lg:hidden" data-clients-cards>
            {orgs.map((o) => (
              <li key={o.id} className="px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link
                    href={`/plateforme/${o.id}`}
                    className="inline-flex min-h-6 items-center font-semibold text-fg hover:text-accent"
                  >
                    {o.name}
                  </Link>
                  {badges(o)}
                </div>
                <p className="mt-0.5 text-xs text-muted">{where(o)}</p>
                {modules(o).length > 0 && <div className="mt-1.5">{moduleChips(o)}</div>}
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                  <dt className="text-muted">Propriétaire</dt>
                  <dd className="truncate">{o.ownerEmail ?? "—"}</dd>
                  {o.groups.length > 0 && (
                    <>
                      <dt className="text-muted">Groupe</dt>
                      <dd className="truncate">{o.groups.join(", ")}</dd>
                    </>
                  )}
                  <dt className="text-muted">Connexion</dt>
                  <dd>{dateTimeFr(o.lastLoginAt)}</dd>
                </dl>
                <div className="mt-2.5 flex gap-2">
                  <Link
                    href={`/plateforme/${o.id}`}
                    className="inline-flex h-11 flex-1 items-center justify-center gap-1 rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:border-accent"
                  >
                    Fiche
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Link>
                  {canAssist(o) && (
                    <AssistButton
                      organizationId={o.id}
                      clientName={o.name}
                      className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:border-accent"
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto px-2 pb-2 lg:block">
            <table className={tableClass} data-clients>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Où</th>
                  <th>Modules</th>
                  <th>Groupe</th>
                  <th>Dernière connexion</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id}>
                    <td className="min-w-56">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/plateforme/${o.id}`}
                          className="inline-flex min-h-6 items-center font-semibold text-fg hover:text-accent"
                        >
                          {o.name}
                        </Link>
                        {badges(o)}
                      </span>
                      <span className="block text-xs text-muted">{o.ownerEmail ?? "Propriétaire : —"}</span>
                      <span className="block text-xs text-muted">Créé le {dateFr(o.createdAt)}</span>
                    </td>
                    <td className="text-sm">
                      {o.cities.join(", ") || "—"}
                      <span className="num block text-xs text-muted">{pluriel(o.establishments, "établissement")}</span>
                    </td>
                    <td>{moduleChips(o)}</td>
                    <td className="text-xs">{o.groups.join(", ") || "—"}</td>
                    <td className="whitespace-nowrap text-sm">
                      {dateTimeFr(o.lastLoginAt)}
                      <span className="block text-xs">
                        {o.suspendedAt ? (
                          <span className="text-danger">Suspendu</span>
                        ) : (
                          <span className="text-success">Actif</span>
                        )}
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center justify-end gap-1.5">
                        {canAssist(o) && (
                          <AssistButton
                            organizationId={o.id}
                            clientName={o.name}
                            className={`${iconButton} whitespace-nowrap`}
                          />
                        )}
                        <Link
                          href={`/plateforme/${o.id}`}
                          className={iconButton}
                          aria-label={`Fiche de ${o.name}`}
                          title="Fiche"
                        >
                          <ChevronRight className="h-4 w-4" aria-hidden />
                        </Link>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <p className="mt-3 text-center text-xs text-muted" data-clients-count>
        {pluriel(found.length, "client")}
        {pages > 1 ? ` · page ${page} sur ${pages}` : ""}
      </p>
      <Pager page={page} pages={pages} href={(n) => href({ page: n })} label="Pages des clients" className="mt-3" />
    </>
  );
}
