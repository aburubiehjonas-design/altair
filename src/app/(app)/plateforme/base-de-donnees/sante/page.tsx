import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert, Info, XCircle } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { RLS_EXEMPT, dbHealth, dbViews } from "@/lib/services/platform/db-explorer";
import { dbGuardOverview } from "@/lib/services/platform/db-guard";
import { dbSpeed, type SlowQuery } from "@/lib/services/platform/db-speed";
import { loadTableRoles } from "@/lib/platform/code-map";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { dateFr, dateTimeFr } from "../../tabs";
import { TableName } from "../table-name";
import { READ_ONLY_NOTE, bytes, num } from "../format";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Santé de la base");
export const dynamic = "force-dynamic";

const ICON = {
  ok: [CheckCircle2, "text-success", "Respecté"],
  warning: [CircleAlert, "text-warning", "À regarder"],
  danger: [XCircle, "text-danger", "À corriger"],
  info: [Info, "text-info", "Pas encore mesuré"],
} as const;

/** Santé et homogénéité de la base en ligne (lot 4 Base de données, v0.491) : règles du test db-regles mesurées en direct. */
export default async function DatabaseHealthPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [h, views, guard, speed, roles] = await Promise.all([
    dbHealth(s.user.id),
    dbViews(s.user.id),
    dbGuardOverview(s.user.id),
    dbSpeed(s.user.id),
    loadTableRoles(),
  ]);
  const lastRun = guard.runs[0];
  const delta = (n: number | null) => (n === null ? "—" : `${n >= 0 ? "+" : "−"}${bytes(Math.abs(n))}`);
  const ok = h.rules.filter((r) => r.tone === "ok").length;
  return (
    <>
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-health>
        <Card>
          <CardTitle hint="Mesurées maintenant sur la base en ligne. Les mêmes règles sont vérifiées par un test avant chaque mise à jour : une nouvelle table qui ne les respecte pas est refusée.">
            {`Santé et homogénéité · ${ok}/${h.rules.length} règles respectées`}
          </CardTitle>
          <ul className="grid gap-x-6 lg:grid-cols-2" data-db-rules>
            {h.rules.map((r) => {
              const [Icon, color, label] = ICON[r.tone];
              return (
                <li key={r.key} className="flex gap-3 border-b border-border py-3" data-rule={r.key} data-tone={r.tone}>
                  <Icon className={`mt-0.5 size-5 shrink-0 ${color}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-fg">
                      {r.label}{" "}
                      <span className={`text-meta font-medium ${color}`}>
                        · {label}
                        {r.count && r.tone !== "ok" ? ` (${num(r.count)})` : ""}
                      </span>
                    </p>
                    <p className="text-sm text-muted">{r.why}</p>
                    {r.examples.length && r.tone !== "ok" ? (
                      <p className="mt-1 break-all font-mono text-xs text-muted">{r.examples.join(", ")}</p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-sm text-muted">
            {num(h.personal)} colonnes personnelles et {num(h.secret)} colonnes secrètes repérées par leur nom.
          </p>
          <details className="mt-1 text-sm" data-db-exempt>
            <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
              {Object.keys(RLS_EXEMPT).length} tables partagées hors cloisonnement, toujours filtrées par les services
            </summary>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {Object.entries(RLS_EXEMPT).map(([t, why]) => (
                <div key={t}>
                  <dt className="font-mono text-xs font-semibold text-fg">{t}</dt>
                  <dd className="text-muted">{why}</dd>
                </div>
              ))}
            </dl>
          </details>
        </Card>
        <Card data-db-guard>
          <CardTitle hint="Chaque nuit à partir de 4 h : cloisonnement de chaque table d'un restaurant, rôle d'isolation, registres impossibles à modifier ou à effacer, délai des requêtes, croissance des tables. Une protection abîmée déclenche l'alerte par e-mail (signal de vie) et la supervision.">
            {lastRun
              ? lastRun.ok
                ? "Garde de la nuit : tout est protégé"
                : "Garde de la nuit : protection à réparer"
              : "Garde de la nuit : pas encore passée"}
          </CardTitle>
          {lastRun ? (
            <div className="grid gap-2 text-sm">
              <p className="text-muted">
                Dernier contrôle {dateTimeFr(lastRun.checkedAt)} · {num(lastRun.tables)} tables · {bytes(lastRun.bytes)}{" "}
                · {lastRun.durationMs} ms
              </p>
              {lastRun.problems.length ? (
                <ul className="list-disc pl-5 text-danger">
                  {lastRun.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : null}
              {lastRun.warnings.length ? (
                <ul className="list-disc pl-5 text-warning">
                  {lastRun.warnings.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted">Le premier contrôle aura lieu la nuit prochaine.</p>
          )}
          {guard.top.length ? (
            <>
              <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">
                Tables qui grossissent le plus (mesure du {dateFr(guard.statsDay ? new Date(guard.statsDay) : null)})
              </h3>
              <table className={`${tableClass} max-sm:[&_td]:min-w-0! [&_td]:px-1.5! [&_th]:px-1.5!`}>
                <caption className="sr-only">Croissance des tables</caption>
                <thead>
                  <tr>
                    <th scope="col">Table</th>
                    <th scope="col" className="text-right">
                      Taille
                    </th>
                    <th scope="col" className="text-right">
                      7 jours
                    </th>
                    <th scope="col" className="text-right">
                      30 jours
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {guard.top.map((t) => (
                    <tr key={t.table}>
                      <td>
                        <TableName name={t.table} role={roles[t.table]} />
                      </td>
                      <td className="whitespace-nowrap text-right tabular-nums">{bytes(t.bytes)}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">{delta(t.week)}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">{delta(t.month)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {guard.top.some((t) => t.month === null) && (
                <p className="mt-2 text-xs text-muted">« — » : pas encore assez de jours de mesure pour comparer.</p>
              )}
            </>
          ) : null}
        </Card>
        <Card data-db-speed>
          <CardTitle hint="Statistiques tenues par PostgreSQL, aucune donnée lue. Un index jamais utilisé ralentit chaque écriture sans accélérer aucune lecture ; une grosse table relue en entier manque souvent d'un index.">
            Vitesse de la base
          </CardTitle>
          <p className="text-sm text-muted">
            {speed.statsSince
              ? `Comptage depuis ${speed.statsExact ? "" : "au moins "}le ${dateTimeFr(speed.statsSince)}`
              : "Comptage non disponible"}{" "}
            · lectures servies par la mémoire :{" "}
            {speed.cacheHitPct === null ? "Donnée manquante" : `${speed.cacheHitPct.toLocaleString("fr-FR")}\u00a0%`}
          </p>
          <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Requêtes les plus coûteuses</h3>
          {speed.statements ? (
            <>
              <p className="mb-1 text-xs text-muted">
                Pages des restaurants et de l&apos;administration, sans les contrôles qu&apos;ALTAIR fait sur sa base.
              </p>
              <Queries caption="Requêtes au temps total le plus long" list={speed.statements.byTotal} />
              <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Requêtes les plus lentes en moyenne</h3>
              <Queries caption="Requêtes au temps moyen le plus long" list={speed.statements.byMean} />
            </>
          ) : (
            <p className="text-sm text-muted" data-db-statements-off>
              Mesure des requêtes pas encore active sur ce serveur (elle démarre avec la base après la mise à jour qui
              l&apos;ajoute).
            </p>
          )}
          <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">
            Index jamais utilisés ({num(speed.unusedTotal.count)}
            {speed.unusedTotal.count ? `, ${bytes(speed.unusedTotal.bytes)}` : ""})
          </h3>
          {speed.unusedIndexes.length ? (
            <div data-db-unused-indexes>
              <IndexList list={speed.unusedIndexes.slice(0, INDEXES_SHOWN)} />
              {speed.unusedIndexes.length > INDEXES_SHOWN ? (
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
                    Voir les {speed.unusedIndexes.length - INDEXES_SHOWN} suivants
                  </summary>
                  <IndexList list={speed.unusedIndexes.slice(INDEXES_SHOWN)} />
                </details>
              ) : null}
              {speed.unusedTotal.count > speed.unusedIndexes.length ? (
                <p className="mt-1 text-sm text-muted">
                  Et {num(speed.unusedTotal.count - speed.unusedIndexes.length)} autres plus petits.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted">Aucun.</p>
          )}
          <p className="mt-1 text-xs text-muted">
            À juger sur plusieurs semaines : un index des clôtures de mois ou des contrôles ne sert qu&apos;à ces
            moments.
          </p>
          <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Grosses tables relues en entier</h3>
          {speed.seqScans.length ? (
            <ul className="list-disc pl-5 text-sm" data-db-seq-scans>
              {speed.seqScans.map((t) => (
                <li key={t.table}>
                  <TableName name={t.table} role={roles[t.table]} />
                  {num(t.seqScans)} lectures complètes · {num(t.liveRows)} lignes
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune.</p>
          )}
          <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Lignes mortes en attente de nettoyage</h3>
          {speed.deadRows.length ? (
            <ul className="list-disc pl-5 text-sm" data-db-dead-rows>
              {speed.deadRows.map((t) => (
                <li key={t.table}>
                  <TableName name={t.table} role={roles[t.table]} />
                  {num(t.dead)} mortes pour {num(t.live)} vivantes · dernier nettoyage{" "}
                  {t.lastVacuum ? dateTimeFr(t.lastVacuum) : "jamais"}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune table en retard de nettoyage.</p>
          )}
        </Card>
        <Card>
          <CardTitle hint="Chaque ouverture d'une fiche de table est inscrite au journal de la plateforme (une fois par heure et par table).">
            Consultations de la base
          </CardTitle>
          {views.length ? (
            <>
              <ViewList list={views.slice(0, VIEWS_SHOWN)} roles={roles} />
              {views.length > VIEWS_SHOWN ? (
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
                    Voir les {views.length - VIEWS_SHOWN} précédentes
                  </summary>
                  <ViewList list={views.slice(VIEWS_SHOWN)} roles={roles} />
                </details>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted">Aucune fiche ouverte pour l&apos;instant.</p>
          )}
        </Card>
      </div>
    </>
  );
}

/** 376 → « 376 ms », 12 340 → « 12 s », 200 000 → « 3 min ». */
const duration = (ms: number) =>
  ms < 1000
    ? `${num(ms)} ms`
    : ms < 120_000
      ? `${num(Math.round(ms / 1000))} s`
      : `${num(Math.round(ms / 60_000))} min`;

/** Requêtes montrées d'abord : les cinq premières, les suivantes à la demande. */
const QUERIES_SHOWN = 5;
function Queries({ caption, list }: { caption: string; list: SlowQuery[] }) {
  if (!list.length) return <p className="text-sm text-muted">Aucune requête mesurée pour l&apos;instant.</p>;
  const rest = list.slice(QUERIES_SHOWN);
  return (
    <>
      <QueryList caption={caption} list={list.slice(0, QUERIES_SHOWN)} />
      {rest.length ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
            {rest.length > 1 ? `Voir les ${rest.length} suivantes` : "Voir la suivante"}
          </summary>
          <QueryList caption={`${caption} (suite)`} list={rest} />
        </details>
      ) : null}
    </>
  );
}

/** Une requête sur toute la largeur, ses mesures dessous : en tableau, le texte tenait sur 10 lettres au téléphone. */
function QueryList({ caption, list }: { caption: string; list: SlowQuery[] }) {
  return (
    <ul className="divide-y divide-border" aria-label={caption} data-db-statements>
      {list.map((q, i) => (
        <li key={i} className="py-2">
          <p className="font-mono text-xs text-fg wrap-anywhere">{q.query}</p>
          <p className="mt-1 text-sm tabular-nums text-muted">
            {num(q.calls)} {q.calls > 1 ? "appels" : "appel"} · {q.meanMs.toLocaleString("fr-FR")} ms en moyenne ·{" "}
            {duration(q.totalMs)} en tout
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Index montrés d'abord : les plus gros, les seuls qui pèsent vraiment. */
const INDEXES_SHOWN = 6;
function IndexList({ list }: { list: { table: string; index: string; bytes: number }[] }) {
  return (
    <ul className="grid gap-x-6 sm:grid-cols-2">
      {list.map((i) => (
        <li key={i.index} className="flex items-baseline justify-between gap-3 border-b border-border py-1.5">
          <span className="min-w-0 font-mono text-xs text-fg wrap-anywhere">{i.index}</span>
          <span className="shrink-0 text-sm tabular-nums text-muted">{bytes(i.bytes)}</span>
        </li>
      ))}
    </ul>
  );
}

const VIEWS_SHOWN = 8;
function ViewList({ list, roles }: { list: Awaited<ReturnType<typeof dbViews>>; roles: Record<string, string> }) {
  return (
    <ul className="divide-y divide-border" data-db-views>
      {list.map((v, i) => (
        <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
          <span className="min-w-0">
            {v.table ? <TableName name={v.table} role={roles[v.table]} /> : "Table inconnue"}
          </span>
          <span className="text-muted">
            {v.who ?? "Compte supprimé"} · {dateTimeFr(v.at)}
          </span>
        </li>
      ))}
    </ul>
  );
}
