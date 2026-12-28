import { uneLigne } from "@/lib/platform/texte";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { clientList } from "@/lib/services/platform/client-list";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { founderSummary } from "@/lib/platform/founder-summary";
import { CLIENT_FILTERS, CLIENT_SORTS, parseClientFilter, parseClientSort } from "@/lib/platform/client-filters";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { pageParam, param } from "@/lib/web/params";
import { pluriel } from "@/lib/format/pluriel";
import { FounderNumbers } from "./clients-chiffres";
import { ClientsList } from "./clients-liste";
import { iconButton, num } from "./tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR");
export const dynamic = "force-dynamic";

const CLIENTS_PER_PAGE = 25;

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
  return (
    <>
      {param(sp.supprime) === "1" && (
        <div className="mb-6" role="status" data-client-supprime>
          <Alert tone="success" title="Client supprimé définitivement">
            Ses données sont effacées. La trace de la suppression est dans{" "}
            <Link href="/plateforme/journal" className="inline-flex min-h-8 items-center underline">
              Technique › Journal
            </Link>
            .
          </Alert>
        </div>
      )}
      <FounderNumbers
        sum={sum}
        health={health}
        signupOpen={settings.signupOpen}
        newHref={href({ filtre: "nouveaux" })}
      />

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
        <ClientsList orgs={orgs} />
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
