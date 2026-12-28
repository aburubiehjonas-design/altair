import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { DbExplorerError, dbTable } from "@/lib/services/platform/db-explorer";
import { loadTableRoles } from "@/lib/platform/code-map";
import { groupBy } from "@/lib/cache/memo";
import { domainLabel, domainOf } from "@/lib/platform/db-catalog";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { DbEventList } from "../event-list";
import { READ_ONLY_NOTE, bytes, num, rowTitle, shortCell, splitPreview, typeFr } from "../format";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Table");
export const dynamic = "force-dynamic";

const ON_DELETE: Record<string, string> = {
  c: "supprimée avec",
  n: "vidée si suppression",
  r: "bloque la suppression",
  a: "bloque la suppression",
  d: "valeur par défaut",
};

/** Au-delà, les tables dépendantes se rangent par domaine : `organizations` en a près de 300. */
const LINKS_SHOWN = 15;
const inLink = (l: { src: string; col: string }) => (
  <li key={`${l.src}.${l.col}`}>
    <Link
      className="inline-flex min-h-8 max-w-full items-center text-accent underline underline-offset-2 wrap-anywhere"
      href={`/plateforme/base-de-donnees/${l.src}`}
    >
      {l.src}
    </Link>{" "}
    <span className="text-muted">par {l.col}</span>
  </li>
);

/** Fiche d'une table (lot 4 Base de données, v0.491) : colonnes, liens, index, contrôles, aperçu masqué. Ouverture journalisée. */
export default async function DatabaseTablePage({ params }: { params: Promise<{ table: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { table } = await params;
  let t: Awaited<ReturnType<typeof dbTable>>;
  try {
    t = await dbTable(s.user.id, table);
  } catch (e) {
    if (e instanceof DbExplorerError) notFound();
    throw e;
  }
  const role = (await loadTableRoles())[t.name];
  const { shown, empty } = splitPreview(t.columns, t.preview);
  const personal = t.columns.filter((c) => c.cls === "personnel").length;

  return (
    <>
      <Link
        href="/plateforme/base-de-donnees#tables"
        className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-sm text-accent hover:underline pointer-coarse:min-h-11"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Toutes les tables
      </Link>
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-table={t.name}>
        <Card>
          <CardTitle
            hint={`${domainLabel(t.domain)} · ${t.indexes.length} index · ${pluriel(t.checks.length, "contrôle")} · ${pluriel(t.inLinks.length, "lien entrant")}`}
            wrap
            action={
              t.tenant ? (
                t.rls ? (
                  <Badge tone="success" className="max-w-full whitespace-normal!">
                    Cloisonnée par restaurant
                  </Badge>
                ) : (
                  <Badge tone="warning" className="max-w-full whitespace-normal!">
                    Partagée, filtrée par les services
                  </Badge>
                )
              ) : (
                <Badge tone="neutral" className="max-w-full whitespace-normal!">
                  Commune à la plateforme
                </Badge>
              )
            }
          >
            {t.name}
          </CardTitle>
          {role ? (
            <p className="mb-4 max-w-3xl text-sm text-fg" data-db-role>
              {role}
            </p>
          ) : null}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-db-table-stats>
            {[
              ["Lignes", `≈ ${num(t.rows)}`],
              ["Taille", bytes(t.bytes)],
              ["Écritures depuis le redémarrage", num(t.writes)],
              ["Colonnes", num(t.columns.length)],
              ["Colonnes personnelles", num(personal)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-surface-2 p-3">
                <dt className="text-meta text-muted">{k}</dt>
                <dd className="text-xl font-semibold tabular-nums text-fg">{v}</dd>
              </div>
            ))}
          </dl>
          {t.triggers.length ? (
            <p className="mt-3 text-sm text-muted wrap-anywhere">
              Déclencheurs : <span className="font-mono text-xs">{t.triggers.join(", ")}</span>
            </p>
          ) : null}
        </Card>

        <Card>
          <CardTitle hint="Les 20 lignes les plus récentes. Seuls les nombres, dates, codes et noms de choses sont lus ; textes libres « [texte] », données personnelles « •••• », secrets « [secret] » : pour eux, la base ne renvoie que « rempli ou vide ».">
            Aperçu des lignes
          </CardTitle>
          {t.preview.length ? (
            <>
              {/* Téléphone : une ligne à la fois, colonne et valeur face à face, sans glisser de côté. */}
              <ul className="divide-y divide-border sm:hidden" data-db-apercu-telephone>
                {t.preview.map((r, i) => (
                  <li key={i}>
                    <details className="group">
                      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-fg">
                        {rowTitle(t.columns, r, i)}
                        <ChevronDown
                          aria-hidden
                          className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                        />
                      </summary>
                      <dl className="grid gap-1 pb-3 text-xs">
                        {shown.map((j) => (
                          <div key={j} className="flex justify-between gap-3">
                            <dt className="font-mono text-muted wrap-anywhere">{t.columns[j]!.name}</dt>
                            <dd className="text-right font-mono text-fg wrap-anywhere">{shortCell(r[j]!)}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className={tableClass}>
                  <caption className="sr-only">Aperçu masqué {deNom(t.name)}</caption>
                  <thead>
                    <tr>
                      {shown.map((j) => (
                        <th key={j} scope="col" className="font-mono text-xs">
                          {t.columns[j]!.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.preview.map((r, i) => (
                      <tr key={i}>
                        {shown.map((j) => (
                          <td
                            key={j}
                            className="whitespace-nowrap font-mono text-xs"
                            title={shortCell(r[j]!) === r[j] ? undefined : r[j]}
                          >
                            {shortCell(r[j]!)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {empty.length ? (
                <p className="mt-3 text-xs text-muted wrap-anywhere" data-db-colonnes-vides>
                  {empty.length > 1 ? "Colonnes vides" : "Colonne vide"} sur ces lignes :{" "}
                  <span className="font-mono">{empty.join(", ")}</span>
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted">Table vide.</p>
          )}
        </Card>

        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardTitle hint="Le type en clair, puis son nom dans PostgreSQL.">Colonnes</CardTitle>
            <PhoneFold label={`Voir les ${t.columns.length} colonnes`}>
              <ul className="divide-y divide-border" data-db-columns>
                {t.columns.map((c) => (
                  <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="w-full font-mono text-xs font-semibold text-fg wrap-anywhere sm:w-56">
                      {c.name}
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-fg">
                      {typeFr(c.type)} <span className="font-mono text-xs text-muted">{c.type}</span>
                    </span>
                    <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-muted">
                      {c.link ? (
                        <Link
                          className="inline-flex min-h-8 items-center text-sm text-accent hover:underline"
                          href={`/plateforme/base-de-donnees/${c.link}`}
                        >
                          → {c.link}
                        </Link>
                      ) : null}
                      {c.cls === "personnel" ? (
                        <Badge tone="info">Donnée personnelle</Badge>
                      ) : c.cls === "secret" ? (
                        <Badge tone="neutral">Secret, jamais lu</Badge>
                      ) : c.hasDefault ? (
                        <span>valeur par défaut</span>
                      ) : null}
                      <span>{c.required ? "Obligatoire" : "Facultative"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </PhoneFold>
          </Card>

          <div className="grid gap-6">
            <Card>
              <CardTitle hint="Tables qui pointent vers celle-ci.">Tables qui en dépendent</CardTitle>
              {t.inLinks.length ? (
                t.inLinks.length <= LINKS_SHOWN ? (
                  <ul className="grid gap-1 text-sm">{t.inLinks.map(inLink)}</ul>
                ) : (
                  <ul className="divide-y divide-border text-sm" data-db-liens-domaines>
                    {[...groupBy(t.inLinks, (l) => domainLabel(domainOf(l.src)))]
                      .sort(([a], [b]) => a.localeCompare(b, "fr"))
                      .map(([label, links]) => (
                        <li key={label}>
                          <details className="group">
                            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 font-medium text-fg">
                              <span>
                                {label} <span className="num font-normal text-muted">{links.length}</span>
                              </span>
                              <ChevronDown
                                aria-hidden
                                className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                              />
                            </summary>
                            <ul className="grid gap-1 pb-3">{links.map(inLink)}</ul>
                          </details>
                        </li>
                      ))}
                  </ul>
                )
              ) : (
                <p className="text-sm text-muted">Aucune.</p>
              )}
              {t.outLinks.length ? (
                <>
                  <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Liens vers d&apos;autres tables</h3>
                  <ul className="grid gap-1 text-sm">
                    {t.outLinks.map((l) => (
                      <li key={l.col}>
                        <span className="font-mono text-xs">{l.col}</span> →{" "}
                        <Link
                          className="inline-flex min-h-8 max-w-full items-center text-accent underline underline-offset-2 wrap-anywhere"
                          href={`/plateforme/base-de-donnees/${l.dst}`}
                        >
                          {l.dst}
                        </Link>{" "}
                        <span className="text-muted">({ON_DELETE[l.rule] ?? "rien"})</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </Card>
            <Card>
              <CardTitle hint="Index (lecture rapide) et contrôles imposés par la base.">Index et contrôles</CardTitle>
              <ul className="grid gap-1.5 text-xs wrap-anywhere">
                {t.indexes.map((i) => (
                  <li key={i.name}>
                    <span className="font-mono font-semibold">{i.name}</span>{" "}
                    <span className="font-mono text-muted">
                      {i.def.replace(/^CREATE (UNIQUE )?INDEX \S+ ON \S+ USING /, "$1")}
                    </span>
                  </li>
                ))}
                {t.checks.map((c) => (
                  <li key={c.name}>
                    <span className="font-mono font-semibold">{c.name}</span>{" "}
                    <span className="font-mono text-muted">{c.def}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>

        <Card>
          <CardTitle hint="Derniers événements du journal pour ce type de fiche, toutes organisations.">
            Qui a fait quoi sur cette table
          </CardTitle>
          {t.events.length ? (
            <>
              <DbEventList events={t.events} />
              {t.auditType && (
                <Link
                  href={`/plateforme/base-de-donnees/qui-a-fait-quoi?q=${encodeURIComponent(t.auditType)}`}
                  className="mt-3 inline-flex min-h-8 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-11"
                >
                  Tout voir dans « Qui a fait quoi »
                </Link>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">Aucun événement au journal pour ce type de fiche.</p>
          )}
        </Card>
      </div>
    </>
  );
}
