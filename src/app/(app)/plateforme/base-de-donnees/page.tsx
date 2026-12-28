import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dbOverview } from "@/lib/services/platform/db-explorer";
import { DB_DOMAINS, domainLabel } from "@/lib/platform/db-catalog";
import { Badge, Card, CardTitle, Input, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { loadTableRoles } from "@/lib/platform/code-map";
import { shortRole } from "@/lib/platform/table-roles";
import { trouveMots } from "@/lib/format/sans-accent";
import { READ_ONLY_NOTE, bytes, num } from "./format";
import { pageParam, param } from "@/lib/web/params";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Base de données");
export const dynamic = "force-dynamic";

const KEYS = ["domaine", "perso", "q", "tri", "page"] as const;

const TABLES_PER_PAGE = 25;

/**
 * Admin ALTAIR › Base de données (lot 4 du chantier Base de données, v0.491) : vue d'ensemble, carte des domaines et liste
 * des tables. Super-administrateur seulement (404 sinon), lecture seule.
 */
export default async function DatabasePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const raw = await searchParams;
  // Paramètre répété (« ?q=a&q=b ») : le premier compte, plus d'erreur 500 (C14-002).
  const sp = Object.fromEntries(KEYS.map((k) => [k, param(raw[k])])) as Record<(typeof KEYS)[number], string>;
  const [o, roles] = await Promise.all([dbOverview(s.user.id), loadTableRoles()]);
  const maxBytes = Math.max(1, ...o.domains.map((d) => d.bytes));
  const q = sp.q.trim();
  const tri = sp.tri === "nom" || sp.tri === "lignes" ? sp.tri : "taille";
  const list = o.tables
    .filter((t) => !sp.domaine || t.domain === sp.domaine)
    .filter((t) => sp.perso !== "1" || t.personal > 0)
    .filter((t) => !q || t.name.includes(q.toLowerCase()) || trouveMots(roles[t.name], q))
    .sort((a, b) =>
      tri === "nom" ? a.name.localeCompare(b.name) : tri === "lignes" ? b.rows - a.rows : b.bytes - a.bytes,
    );
  // Plus de 250 tables : 25 par page (refonte v0.660), les filtres sont gardés d'une page à l'autre.
  const pages = Math.max(1, Math.ceil(list.length / TABLES_PER_PAGE));
  const page = Math.min(pages, pageParam(sp.page));
  const shown = list.slice((page - 1) * TABLES_PER_PAGE, page * TABLES_PER_PAGE);
  const pageHref = (n: number) => {
    const u = new URLSearchParams();
    for (const k of ["domaine", "perso", "q", "tri"] as const) if (sp[k]) u.set(k, sp[k]);
    if (n > 1) u.set("page", String(n));
    const str = u.toString();
    return `/plateforme/base-de-donnees${str ? `?${str}` : ""}#tables`;
  };

  return (
    <>
      <p className="mb-4 text-sm text-muted" data-readonly-note>
        {READ_ONLY_NOTE}
      </p>
      <div className="grid gap-6" data-db-overview>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Taille de la base", bytes(o.bytes)],
            ["Tables", num(o.tables.length)],
            ["Liens entre tables", num(o.relations)],
            ["Colonnes personnelles", num(o.personal)],
            ["PostgreSQL", o.version?.split(" ")[0] ?? "Donnée manquante"],
          ].map(([k, v]) => (
            <Card key={k} className="p-4">
              <p className="text-meta text-muted">{k}</p>
              <p className="text-xl font-semibold text-fg">{v}</p>
            </Card>
          ))}
        </div>

        <Card data-db-map>
          <CardTitle
            hint={`${o.domains.length} domaines, ${num(o.tables.length)} tables. Touchez un domaine pour filtrer ses tables. Toutes les tables d'un restaurant sont aussi reliées à leur organisation (Structure).`}
          >
            Carte de la base
          </CardTitle>
          <PhoneFold label={`Voir les ${o.domains.length} domaines`}>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {o.domains.map((d) => (
                <li key={d.key}>
                  <Link
                    href={`/plateforme/base-de-donnees?domaine=${d.key}#tables`}
                    aria-current={sp.domaine === d.key ? "true" : undefined}
                    className="flex h-full flex-col gap-1.5 rounded-xl border border-border bg-surface p-4 hover:border-accent aria-[current=true]:border-accent"
                  >
                    <span className="font-semibold text-fg">{d.label}</span>
                    <span className="text-sm text-muted">{d.hint}</span>
                    <span className="text-meta text-muted">
                      {num(d.tables)} tables · ≈ {num(d.rows)} lignes · {bytes(d.bytes)}
                    </span>
                    <span className="h-1.5 rounded-full bg-surface-2" aria-hidden>
                      <span
                        className="block h-1.5 rounded-full bg-accent"
                        style={{ width: `${Math.max(2, Math.round((d.bytes / maxBytes) * 100))}%` }}
                      />
                    </span>
                    <span className="text-meta text-muted">Plus grosses : {d.biggest.join(", ") || "Aucune"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </PhoneFold>
          <h3 className="mt-5 mb-2 text-sm font-semibold text-fg">Liens entre domaines</h3>
          <PhoneFold label="Voir les liens">
            <ul className="grid gap-x-6 text-sm sm:grid-cols-2 lg:grid-cols-4" data-db-links>
              {o.links.slice(0, 16).map((l) => (
                <li
                  key={`${l.a}-${l.b}`}
                  className="flex items-baseline justify-between gap-3 border-b border-border py-1.5"
                >
                  <span className="min-w-0 text-fg">
                    {domainLabel(l.a)} ↔ {domainLabel(l.b)}
                  </span>
                  <span className="tabular-nums text-muted">{num(l.n)}</span>
                </li>
              ))}
            </ul>
          </PhoneFold>
        </Card>

        <Card id="tables">
          <CardTitle hint="Lignes et activité estimées par PostgreSQL (statistiques). Ouvrez une table pour voir ses colonnes, ses liens et un aperçu masqué.">
            Tables
          </CardTitle>
          <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
            <label className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-meta text-muted">
              Domaine
              <Select className="max-w-full" name="domaine" defaultValue={sp.domaine}>
                <option value="">Tous les domaines</option>
                {DB_DOMAINS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-meta text-muted">
              Trier par
              <Select className="max-w-full" name="tri" defaultValue={tri}>
                <option value="taille">Taille</option>
                <option value="lignes">Lignes</option>
                <option value="nom">Nom</option>
              </Select>
            </label>
            <label className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-meta text-muted">
              Nom ou rôle
              <Input name="q" defaultValue={sp.q} placeholder="ex. facture" className="w-44 max-w-full" />
            </label>
            <label className="flex h-10 items-center gap-2 text-sm text-fg">
              <input type="checkbox" name="perso" value="1" defaultChecked={sp.perso === "1"} /> Données personnelles
            </label>
            <button className={buttonClass("secondary")} type="submit">
              Filtrer
            </button>
            <span className="ml-auto text-meta text-muted">{pluriel(num(list.length), "table")}</span>
          </form>
          {/* Téléphone : tout sous le nom de la table, sans glisser de côté. */}
          <ul className="divide-y divide-border sm:hidden" data-db-telephone>
            {shown.map((t) => (
              <li key={t.name}>
                <Link href={`/plateforme/base-de-donnees/${t.name}`} className="block min-h-11 py-2">
                  <span className="block break-words text-sm font-medium text-accent">{t.name}</span>
                  {roles[t.name] ? (
                    <span className="block text-sm text-fg" data-db-role>
                      {shortRole(roles[t.name]!)}
                    </span>
                  ) : null}
                  <span className="block text-xs text-muted">
                    {[
                      domainLabel(t.domain),
                      `≈ ${pluriel(num(t.rows), "ligne")}`,
                      bytes(t.bytes),
                      pluriel(t.columns, "colonne"),
                      `${num(t.writes)} écritures`,
                      t.tenant ? (t.rls ? "cloisonnée" : "partagée") : "",
                      t.personal ? `${t.personal} col. perso.` : "",
                      t.secret ? `${t.secret} secr.` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className={tableClass}>
              <caption className="sr-only">Tables de la base</caption>
              <thead>
                <tr>
                  <th scope="col">Table</th>
                  <th scope="col">Domaine</th>
                  <th scope="col" className="text-right">
                    Lignes
                  </th>
                  <th scope="col" className="text-right">
                    Taille
                  </th>
                  <th scope="col" className="text-right">
                    Colonnes
                  </th>
                  <th scope="col">Cloisonnée</th>
                  <th scope="col">Données perso.</th>
                  <th scope="col" className="text-right">
                    Écritures
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.name}>
                    <td>
                      <Link
                        className="inline-flex min-h-8 items-center font-medium text-accent hover:underline"
                        href={`/plateforme/base-de-donnees/${t.name}`}
                      >
                        {t.name}
                      </Link>
                      {roles[t.name] ? (
                        <span className="block max-w-md text-xs text-muted" data-db-role>
                          {shortRole(roles[t.name]!)}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-muted">{domainLabel(t.domain)}</td>
                    <td className="text-right tabular-nums">≈ {num(t.rows)}</td>
                    <td className="text-right tabular-nums">{bytes(t.bytes)}</td>
                    <td className="text-right tabular-nums">{t.columns}</td>
                    <td>
                      {!t.tenant ? (
                        <span className="text-muted">—</span>
                      ) : t.rls ? (
                        <Badge tone="success">Oui</Badge>
                      ) : (
                        <Badge tone="warning" title="Table partagée, filtrée par les services">
                          Partagée
                        </Badge>
                      )}
                    </td>
                    <td>
                      {t.personal ? (
                        <Badge tone="info">{t.personal} col.</Badge>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                      {t.secret ? (
                        <Badge tone="neutral" className="ml-1">
                          {t.secret} secr.
                        </Badge>
                      ) : null}
                    </td>
                    <td className="text-right tabular-nums">{num(t.writes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={pages} href={pageHref} label="Pages des tables" className="mt-4" />
        </Card>
      </div>
    </>
  );
}
