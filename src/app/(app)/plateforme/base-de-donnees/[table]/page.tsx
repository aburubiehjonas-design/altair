import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { DbExplorerError, dbTable } from "@/lib/services/platform/db-explorer";
import { domainLabel } from "@/lib/platform/db-catalog";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { dateTimeFr } from "../../tabs";
import { CHANNEL, READ_ONLY_NOTE, bytes, num } from "../format";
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

/** Tables dépendantes montrées d'abord : `organizations` en a près de 300. */
const LINKS_SHOWN = 15;
const inLink = (l: { src: string; col: string }) => (
  <li key={`${l.src}.${l.col}`}>
    <Link
      className="inline-flex min-h-6 max-w-full items-center text-accent underline underline-offset-2 wrap-anywhere"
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
  const personal = t.columns.filter((c) => c.cls === "personnel").length;

  return (
    <>
      <Link
        href="/plateforme/base-de-donnees#tables"
        className="mb-3 inline-flex min-h-6 items-center gap-1.5 text-sm text-accent hover:underline pointer-coarse:min-h-11"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Toutes les tables
      </Link>
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-table={t.name}>
        <Card>
          <CardTitle
            hint={`${domainLabel(t.domain)} · ${t.columns.length} colonnes · ${t.indexes.length} index · ${t.checks.length} contrôles · ${pluriel(t.inLinks.length, "lien entrant")}`}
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
          <p className="text-sm text-muted">
            ≈ {num(t.rows)} lignes · {bytes(t.bytes)} · {num(t.writes)} écritures depuis le dernier redémarrage de la
            base · {pluriel(personal, "colonne personnelle")}
            {t.triggers.length ? ` · déclencheurs : ${t.triggers.join(", ")}` : ""}
          </p>
        </Card>

        <Card>
          <CardTitle>Colonnes</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <caption className="sr-only">Colonnes de {t.name}</caption>
              <thead>
                <tr>
                  <th scope="col">Colonne</th>
                  <th scope="col">Type</th>
                  <th scope="col">Obligatoire</th>
                  <th scope="col">Lien</th>
                  <th scope="col">Remarque</th>
                </tr>
              </thead>
              <tbody>
                {t.columns.map((c) => (
                  <tr key={c.name}>
                    <td className="font-mono text-xs">{c.name}</td>
                    <td className="font-mono text-xs text-muted">{c.type}</td>
                    <td>{c.required ? "Oui" : <span className="text-muted">Non</span>}</td>
                    <td>
                      {c.link ? (
                        <Link
                          className="inline-flex min-h-6 items-center text-accent hover:underline"
                          href={`/plateforme/base-de-donnees/${c.link}`}
                        >
                          {c.link}
                        </Link>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td>
                      {c.cls === "personnel" ? (
                        <Badge tone="info">Donnée personnelle</Badge>
                      ) : c.cls === "secret" ? (
                        <Badge tone="neutral">Secret, jamais lu</Badge>
                      ) : c.hasDefault ? (
                        <span className="text-muted">valeur par défaut</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle hint="Tables qui pointent vers celle-ci.">Tables qui en dépendent</CardTitle>
            {t.inLinks.length ? (
              <>
                <ul className="grid gap-1 text-sm">{t.inLinks.slice(0, LINKS_SHOWN).map(inLink)}</ul>
                {t.inLinks.length > LINKS_SHOWN && (
                  <details className="mt-2 text-sm">
                    <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
                      Voir les {t.inLinks.length - LINKS_SHOWN} autres
                    </summary>
                    <ul className="grid gap-1">{t.inLinks.slice(LINKS_SHOWN).map(inLink)}</ul>
                  </details>
                )}
              </>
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
                        className="inline-flex min-h-6 max-w-full items-center text-accent underline underline-offset-2 wrap-anywhere"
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
            <ul className="grid gap-1.5 text-xs">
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

        <Card>
          <CardTitle hint="Les 20 lignes les plus récentes. Seuls les nombres, dates, codes et noms de choses sont lus ; textes libres « [texte] », données personnelles « •••• », secrets « [secret] » : pour eux, la base ne renvoie que « rempli ou vide ».">
            Aperçu des lignes
          </CardTitle>
          {t.preview.length ? (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <caption className="sr-only">Aperçu masqué de {t.name}</caption>
                <thead>
                  <tr>
                    {t.columns.map((c) => (
                      <th key={c.name} scope="col" className="font-mono text-xs">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.preview.map((r, i) => (
                    <tr key={i}>
                      {r.map((v, j) => (
                        <td key={j} className="whitespace-nowrap font-mono text-xs">
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">Table vide.</p>
          )}
        </Card>

        <Card>
          <CardTitle hint="Derniers événements du journal pour ce type de fiche, toutes organisations.">
            Qui a fait quoi sur cette table
          </CardTitle>
          {t.events.length ? (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <caption className="sr-only">Derniers événements</caption>
                <thead>
                  <tr>
                    <th scope="col">Quand</th>
                    <th scope="col">Rôle</th>
                    <th scope="col">Client</th>
                    <th scope="col">Action</th>
                    <th scope="col">Canal</th>
                  </tr>
                </thead>
                <tbody>
                  {t.events.map((e, i) => (
                    <tr key={i}>
                      <td className="whitespace-nowrap">{dateTimeFr(new Date(e.at))}</td>
                      <td>{e.who ?? "Système"}</td>
                      <td>{e.org ?? "Plateforme"}</td>
                      <td className="font-mono text-xs">{e.action}</td>
                      <td className="text-muted">{e.source ? (CHANNEL[e.source] ?? e.source) : "Non précisé"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">Aucun événement au journal pour ce type de fiche.</p>
          )}
        </Card>
      </div>
    </>
  );
}
