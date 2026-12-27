import { deLieu } from "@/lib/format/lieu";
import { uneLigne } from "@/lib/platform/texte";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { clientList, type ClientRow } from "@/lib/services/platform/client-list";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { founderSummary } from "@/lib/platform/founder-summary";
import {
  CLIENT_FILTERS,
  CLIENT_SORTS,
  matchesClientFilter,
  parseClientFilter,
  parseClientSort,
} from "@/lib/platform/client-filters";
import { Alert, Badge, Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { pageParam, param } from "@/lib/web/params";
import { pluriel } from "@/lib/format/pluriel";
import { AssistButton } from "./assist-button";
import { dateFr, dateTimeFr, iconButton, num } from "./tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR");
export const dynamic = "force-dynamic";

const HEALTH: Record<CheckStatus, { tone: "success" | "warning" | "danger" | "neutral"; label: string }> = {
  ok: { tone: "success", label: "Tout va bien" },
  attention: { tone: "warning", label: "À surveiller" },
  panne: { tone: "danger", label: "En panne" },
  inconnu: { tone: "neutral", label: "Non mesuré" },
};

const CLIENTS_PER_PAGE = 25;

type Org = ClientRow;

/**
 * Admin ALTAIR › Clients (refonte v0.660) : en tête les chiffres du fondateur (ALTAIR seulement, AD-16), puis la liste des
 * clients avec recherche, filtres et tri (les nouveaux restaurants d'abord), 25 par page (C14-003). Informations de
 * compte seulement ; pour aider un restaurant, « Se connecter » avec un motif obligatoire.
 */
export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const filter = parseClientFilter(param(sp.filtre));
  const sort = parseClientSort(param(sp.tri));
  const [{ all, counts, found }, settings, health] = await Promise.all([
    // Recherche par nom, e-mail, ville, groupe (AD-10), société, téléphone ou SIREN, puis filtre.
    clientList(s.user.id, { q, filter, sort }),
    getPlatformSettings(),
    systemChecks(s.user.id)
      .then(overall)
      .catch((): CheckStatus => "inconnu"),
  ]);
  const pages = Math.max(1, Math.ceil(found.length / CLIENTS_PER_PAGE));
  const page = Math.min(pages, pageParam(sp.page));
  const orgs = found.slice((page - 1) * CLIENTS_PER_PAGE, page * CLIENTS_PER_PAGE);
  const href = (p: { filtre?: string; tri?: string; page?: number }) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    const f = p.filtre ?? filter;
    if (f !== "tous") u.set("filtre", f);
    const t = p.tri ?? sort;
    if (t !== "recents") u.set("tri", t);
    if (p.page && p.page > 1) u.set("page", String(p.page));
    const str = u.toString();
    return str ? `/plateforme?${str}` : "/plateforme";
  };
  // Accueil du fondateur (AD-16) : vrais restaurants seulement, ni le compte de démonstration ni le compte ALTAIR.
  const sum = founderSummary(all);
  const stats: { label: string; value: ReactNode; hint?: string; href?: string }[] = [
    {
      label: "Restaurants inscrits",
      value: num(sum.restaurants),
      hint: [
        pluriel(num(sum.establishments), "établissement"),
        sum.suspended ? pluriel(num(sum.suspended), "suspendu") : "",
        sum.closing ? pluriel(num(sum.closing), "suppression prévue", "suppressions prévues") : "",
      ]
        .filter(Boolean)
        // Le nombre reste avec son mot quand la ligne passe à la suivante.
        .map((x) => x.replace(" ", "\u00a0"))
        .join(" · "),
    },
    { label: "Nouveaux cette semaine", value: num(sum.newThisWeek), href: href({ filtre: "nouveaux" }) },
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
  ];
  const canAssist = (o: Org) => !o.suspendedAt && !o.hasPlatformAdmin && o.hasActiveOwner;
  const modules = (o: Org) => o.modulePacks.filter(isPackCode).map((p) => PACK_LABEL[p]);
  const badges = (o: Org) => (
    <>
      {o.kind !== "production" && (
        <Badge tone={o.kind === "test" ? "info" : "demo"}>{o.kind === "test" ? "ALTAIR" : "Démo"}</Badge>
      )}
      {o.closureRequestedAt ? (
        <Badge tone="danger">Suppression prévue</Badge>
      ) : o.suspendedAt ? (
        <Badge tone="danger">Suspendu</Badge>
      ) : matchesClientFilter(o, "a-confirmer") ? (
        <Badge tone="warning">Adresse non confirmée</Badge>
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
      {param(sp.supprime) === "1" && (
        <div className="mb-6" role="status" data-client-supprime>
          <Alert tone="success" title="Client supprimé définitivement">
            Ses données sont effacées. La trace de la suppression est dans{" "}
            <Link href="/plateforme/journal" className="inline-flex min-h-6 items-center underline">
              Technique › Journal
            </Link>
            .
          </Alert>
        </div>
      )}
      <section aria-label="ALTAIR en chiffres" className="mb-6" data-founder-summary>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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

      <form method="get" className="print:hidden mb-3 flex items-center gap-2" role="search">
        <label htmlFor="pf-q" className="sr-only">
          Rechercher un client
        </label>
        <div className="flex min-h-11 flex-1 items-center gap-2 overflow-hidden rounded-btn border border-border bg-surface px-3 focus-within:border-accent">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            id="pf-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={100}
            placeholder="Rechercher un client (nom, e-mail, téléphone, ville, SIREN)"
            className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </div>
        {filter !== "tous" && <input type="hidden" name="filtre" value={filter} />}
        {sort !== "recents" && <input type="hidden" name="tri" value={sort} />}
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

      <nav
        aria-label="Trier les clients"
        className="print:hidden mb-3 flex items-center gap-x-1 overflow-x-auto text-sm [scrollbar-width:none] sm:flex-wrap"
        data-clients-tri
      >
        <span className="mr-1 shrink-0 text-muted">Trier :</span>
        {CLIENT_SORTS.map((x) => (
          <Link
            key={x.key}
            href={href({ tri: x.key })}
            aria-current={x.key === sort ? "true" : undefined}
            className="inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-muted hover:text-fg aria-[current=true]:bg-accent-soft aria-[current=true]:font-semibold aria-[current=true]:text-accent pointer-coarse:min-h-11"
          >
            {x.label}
          </Link>
        ))}
      </nav>

      {orgs.length === 0 ? (
        <EmptyState title={q || filter !== "tous" ? "Aucun client ne correspond" : "Aucun client"}>
          {q || filter !== "tous" ? (
            <Link href="/plateforme" className="text-accent hover:underline">
              Voir tous les clients
            </Link>
          ) : null}
        </EmptyState>
      ) : (
        <Card className="p-0!">
          {/* Téléphone (AD-09) : une carte par client, nom sur toute la largeur, boutons dessous. */}
          <ul className="divide-y divide-border lg:hidden" data-clients-cards>
            {orgs.map((o) => (
              <li key={o.id} className="px-4 pb-3 pt-1.5">
                <Link
                  href={`/plateforme/${o.id}`}
                  className="flex min-h-11 items-center gap-1.5 font-semibold text-fg hover:text-accent"
                >
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
                    {badges(o)}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                </Link>
                <p className="text-xs text-muted">{where(o)}</p>
                {modules(o).length > 0 && <div className="mt-1.5">{moduleChips(o)}</div>}
                <p className="mt-1.5 text-xs [overflow-wrap:anywhere]">
                  <span className="text-muted">Propriétaire : </span>
                  {o.ownerEmail ?? "aucun"}
                </p>
                {o.groups.length > 0 && (
                  <p className="text-xs [overflow-wrap:anywhere]">
                    <span className="text-muted">Groupe : </span>
                    {o.groups.join(", ")}
                  </p>
                )}
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="min-w-0 text-xs">
                    <span className="text-muted">Connexion : </span>
                    {dateTimeFr(o.lastLoginAt)}
                    {matchesClientFilter(o, "inactifs") && (
                      <span className="block text-warning">Sans action (30 jours)</span>
                    )}
                  </p>
                  {canAssist(o) && (
                    <AssistButton
                      organizationId={o.id}
                      clientName={o.name}
                      className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-btn border border-border bg-surface px-2.5 text-xs font-semibold hover:border-accent"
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
                  <th className="print:hidden">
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
                      <span className="block text-xs text-muted">{o.ownerEmail ?? "Aucun propriétaire"}</span>
                      <span className="block text-xs text-muted">Créé le {dateFr(o.createdAt)}</span>
                    </td>
                    <td className="text-sm">
                      {o.cities.join(", ") || "Donnée manquante"}
                      <span className="num block text-xs text-muted">{pluriel(o.establishments, "établissement")}</span>
                    </td>
                    <td>{moduleChips(o)}</td>
                    <td className="text-xs">{o.groups.join(", ") || "Aucun"}</td>
                    <td className="whitespace-nowrap text-sm">
                      {dateTimeFr(o.lastLoginAt)}
                      <span className="block text-xs">
                        {o.suspendedAt ? (
                          <span className="text-danger">Suspendu</span>
                        ) : matchesClientFilter(o, "inactifs") ? (
                          <span className="text-warning">Sans action (30 jours)</span>
                        ) : matchesClientFilter(o, "a-confirmer") ? null : (
                          <span className="text-success">Ouvert</span>
                        )}
                      </span>
                    </td>
                    <td className="print:hidden">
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
                          aria-label={`Fiche ${deLieu(o.name)}`}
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
        {pluriel(num(found.length), "client")}
      </p>
      {found.length > 0 && (
        <p className="print:hidden mt-2 text-center">
          <a
            href={href({}).replace("/plateforme", "/plateforme/clients/export")}
            className={iconButton}
            data-clients-export
            download
          >
            Télécharger la liste (CSV)
          </a>
        </p>
      )}
      <Pager page={page} pages={pages} href={(n) => href({ page: n })} label="Pages des clients" className="mt-3" />
    </>
  );
}
