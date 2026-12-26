import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { CONNECTORS } from "@/lib/integrations/registry";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dbSources } from "@/lib/services/platform/db-explorer";
import { Badge, Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { dateTimeFr } from "../../tabs";
import { CHANNEL, READ_ONLY_NOTE, num } from "../format";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Sources des données");
export const dynamic = "force-dynamic";

const providerName = (p: string) => CONNECTORS.find((x) => x.provider === p)?.name ?? p;
const OUTCOME: Record<string, ["success" | "warning" | "danger", string]> = {
  success: ["success", "Tout lu"],
  partial: ["warning", "En partie"],
  error: ["danger", "Erreur"],
};

/** D'où viennent les données (lot 4 Base de données, v0.491) : connecteurs par fournisseur et canaux d'écriture du journal. */
export default async function DatabaseSourcesPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const d = await dbSources(s.user.id);
  const total = d.channels.reduce((a, c) => a + c.n, 0);
  const errors = d.connectors.reduce((a, c) => a + c.errors, 0);
  return (
    <>
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <div className="grid gap-6" data-db-sources>
        <Card>
          <CardTitle hint="Logiciels branchés par les clients (Pennylane, caisse, Google…), clients ouverts. Aucun secret n'est lu.">
            Connecteurs
          </CardTitle>
          {d.connectors.length ? (
            <>
              {/* Téléphone : les erreurs et la dernière lecture sortaient de l'écran à droite. */}
              <ul className="divide-y divide-border sm:hidden" data-sources-telephone>
                {d.connectors.map((c) => {
                  const o = c.last ? OUTCOME[c.last.outcome] : undefined;
                  return (
                    <li key={c.provider} className="py-2.5 first:pt-0">
                      <p className="flex items-center justify-between gap-3 text-sm font-medium text-fg">
                        {providerName(c.provider)}
                        {o ? <Badge tone={o[0]}>{o[1]}</Badge> : null}
                      </p>
                      <p className="text-xs text-muted">
                        {pluriel(num(c.orgs), "client")} · {pluriel(num(c.connected), "connecté")}
                        {c.errors ? (
                          <span className="font-medium text-danger"> · {num(c.errors)} en erreur</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted">
                        {c.lastSync ? `Dernière lecture le ${dateTimeFr(new Date(c.lastSync))}` : "Jamais lu"}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className={tableClass}>
                  <caption className="sr-only">Connecteurs par fournisseur</caption>
                  <thead>
                    <tr>
                      <th scope="col">Source</th>
                      <th scope="col" className="text-right">
                        Clients
                      </th>
                      <th scope="col" className="text-right">
                        Connectés
                      </th>
                      <th scope="col" className="text-right">
                        En erreur
                      </th>
                      <th scope="col">Dernière lecture</th>
                      <th scope="col">Résultat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.connectors.map((c) => {
                      const o = c.last ? OUTCOME[c.last.outcome] : undefined;
                      return (
                        <tr key={c.provider}>
                          <td className="font-medium">{providerName(c.provider)}</td>
                          <td className="text-right tabular-nums">{num(c.orgs)}</td>
                          <td className="text-right tabular-nums">{num(c.connected)}</td>
                          <td className="text-right tabular-nums">
                            {c.errors ? <Badge tone="danger">{c.errors}</Badge> : "0"}
                          </td>
                          <td>
                            {c.lastSync ? dateTimeFr(new Date(c.lastSync)) : <span className="text-muted">Jamais</span>}
                          </td>
                          <td>{o ? <Badge tone={o[0]}>{o[1]}</Badge> : <span className="text-muted">—</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {d.failing.length ? (
                <section className="mt-5" data-sources-erreurs>
                  <h3 className="mb-1 text-sm font-semibold text-fg">Connexions à reprendre</h3>
                  <ul className="divide-y divide-border">
                    {d.failing.map((x) => (
                      <li key={x.id} className="py-2.5 text-sm">
                        <p className="wrap-anywhere">
                          <Link
                            href={`/plateforme/${x.orgId}`}
                            className="inline-flex min-h-6 max-w-full items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
                          >
                            {x.org}
                          </Link>{" "}
                          · {providerName(x.provider)}
                        </p>
                        <p className="text-xs text-muted wrap-anywhere">
                          {x.error ?? "Aucune raison donnée"} ·{" "}
                          {x.lastSync ? `dernière lecture le ${dateTimeFr(new Date(x.lastSync))}` : "jamais lu"}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {errors > d.failing.length ? (
                    <p className="mt-2 text-xs text-muted">
                      Les {d.failing.length} plus anciennes sur {num(errors)}.
                    </p>
                  ) : null}
                </section>
              ) : null}
            </>
          ) : (
            <EmptyState title="Aucun connecteur branché">
              Les clients n&apos;ont encore relié aucun logiciel.
            </EmptyState>
          )}
        </Card>
        <Card>
          <CardTitle hint="Canal de chaque écriture inscrite au journal ces 30 derniers jours.">
            Comment les données entrent
          </CardTitle>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {d.channels.map((c) => (
              <li key={c.source ?? "?"} className="rounded-xl border border-border p-4">
                <p className="text-sm text-muted">
                  {CHANNEL[c.source ?? ""] ?? c.source ?? "Non précisé (anciennes lignes)"}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-fg">{share(c.n, total)}</p>
                <span className="mt-2 block h-1.5 rounded-full bg-surface-2" aria-hidden>
                  <span
                    className="block h-1.5 rounded-full bg-accent"
                    style={{ width: `${total ? Math.max(1, Math.round((c.n / total) * 100)) : 0}%` }}
                  />
                </span>
                <p className="mt-2 text-sm text-muted">
                  {pluriel(num(c.n), "écriture")} · {pluriel(num(c.orgs), "organisation")}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">{pluriel(num(d.tablets), "tablette appairée")} en service.</p>
        </Card>
      </div>
    </>
  );
}

/** Part d'un canal : une part infime n'est pas « 0 % ». */
function share(n: number, total: number): string {
  if (!total) return "0 %";
  const pct = Math.round((n / total) * 100);
  return pct === 0 && n > 0 ? "Moins de 1\u00a0%" : `${pct}\u00a0%`;
}
