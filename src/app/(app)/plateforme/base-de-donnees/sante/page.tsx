import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert, Info, XCircle } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { RLS_EXEMPT, dbHealth, dbViews } from "@/lib/services/platform/db-explorer";
import { dbGuardOverview } from "@/lib/services/platform/db-guard";
import { dbSpeed, type SlowQuery } from "@/lib/services/platform/db-speed";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { dateFr, dateTimeFr } from "../../tabs";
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
  const [h, views, guard, speed] = await Promise.all([
    dbHealth(s.user.id),
    dbViews(s.user.id),
    dbGuardOverview(s.user.id),
    dbSpeed(s.user.id),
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
          <ul className="grid gap-3" data-db-rules>
            {h.rules.map((r) => {
              const [Icon, color, label] = ICON[r.tone];
              return (
                <li
                  key={r.key}
                  className="flex gap-3 rounded-xl border border-border p-4"
                  data-rule={r.key}
                  data-tone={r.tone}
                >
                  <Icon className={`mt-0.5 size-5 shrink-0 ${color}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="font-semibold text-fg">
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
            {num(h.personal)} colonnes personnelles et {num(h.secret)} colonnes secrètes repérées par leur nom. Tables
            partagées hors cloisonnement, toujours filtrées par les services :{" "}
            {Object.entries(RLS_EXEMPT)
              .map(([t, why]) => `${t} (${why})`)
              .join(" ; ")}
            .
          </p>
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
              <table className={tableClass}>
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
                      <td className="font-mono text-xs">{t.table}</td>
                      <td className="text-right tabular-nums">{bytes(t.bytes)}</td>
                      <td className="text-right tabular-nums">{delta(t.week)}</td>
                      <td className="text-right tabular-nums">{delta(t.month)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
            {speed.cacheHitPct === null ? "Donnée manquante" : `${speed.cacheHitPct.toLocaleString("fr-FR")} %`}
          </p>
          <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Requêtes les plus coûteuses</h3>
          {speed.statements ? (
            <>
              <QueryTable caption="Requêtes au temps total le plus long" list={speed.statements.byTotal} />
              <h3 className="mt-4 mb-1 text-sm font-semibold text-fg">Requêtes les plus lentes en moyenne</h3>
              <QueryTable caption="Requêtes au temps moyen le plus long" list={speed.statements.byMean} />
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
            <p className="break-all font-mono text-xs text-muted" data-db-unused-indexes>
              {speed.unusedIndexes
                .slice(0, 20)
                .map((i) => `${i.index} (${bytes(i.bytes)})`)
                .join(", ")}
              {speed.unusedTotal.count > 20 ? `, et ${num(speed.unusedTotal.count - 20)} autres plus petits` : ""}
            </p>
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
                  <span className="font-mono text-xs">{t.table}</span> · {num(t.seqScans)} lectures complètes ·{" "}
                  {num(t.liveRows)} lignes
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
                  <span className="font-mono text-xs">{t.table}</span> · {num(t.dead)} mortes pour {num(t.live)}{" "}
                  vivantes · dernier nettoyage {t.lastVacuum ? dateTimeFr(t.lastVacuum) : "jamais"}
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
            <table className={tableClass}>
              <caption className="sr-only">Dernières fiches de table ouvertes</caption>
              <thead>
                <tr>
                  <th scope="col">Quand</th>
                  <th scope="col">Qui</th>
                  <th scope="col">Table</th>
                </tr>
              </thead>
              <tbody>
                {views.map((v, i) => (
                  <tr key={i}>
                    <td>{dateTimeFr(v.at)}</td>
                    <td>{v.who ?? "Compte supprimé"}</td>
                    <td className="font-mono text-xs">{v.table}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted">Aucune fiche ouverte pour l&apos;instant.</p>
          )}
        </Card>
      </div>
    </>
  );
}

function QueryTable({ caption, list }: { caption: string; list: SlowQuery[] }) {
  if (!list.length) return <p className="text-sm text-muted">Aucune requête mesurée pour l&apos;instant.</p>;
  return (
    <div className="overflow-x-auto">
      <table className={tableClass} data-db-statements>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Requête (sans valeurs)</th>
            <th scope="col" className="text-right">
              Appels
            </th>
            <th scope="col" className="text-right">
              Moyenne
            </th>
            <th scope="col" className="text-right">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((q, i) => (
            <tr key={i}>
              <td className="max-w-[48ch] break-all font-mono text-xs">{q.query}</td>
              <td className="text-right tabular-nums">{num(q.calls)}</td>
              <td className="text-right tabular-nums">{`${q.meanMs.toLocaleString("fr-FR")} ms`}</td>
              <td className="text-right tabular-nums">{`${num(Math.round(q.totalMs / 1000))} s`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
