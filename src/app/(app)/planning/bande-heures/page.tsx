import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Ensuite } from "@/components/ui/ensuite";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  asBankDays,
  hourBankBalances,
  hourBankEnabled,
  hourBankYear,
  staffToPost,
  hourBankYearStart,
} from "@/lib/services/team/hour-bank";
import { addDays, fmtHours } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { toggleHourBankAction } from "./actions";

export const metadata: Metadata = { title: "Bande d'heures" };

const signed = (m: number) => (m === 0 ? "0h" : `${m > 0 ? "+" : "−"}${fmtHours(Math.abs(m))}`);
/** Solde : vert à 0 (à moins d'une demi-heure près), orange positif, rouge négatif. */
const pill = (m: number) =>
  cn(
    "inline-block rounded-full px-2.5 py-0.5 text-xs font-bold num",
    Math.abs(m) < 30 ? "bg-ok-soft text-ok" : m > 0 ? "bg-rust-soft text-rust-deep" : "bg-ko-soft text-ko",
  );
const diffCls = (m: number) => (m > 0 ? "text-rust font-semibold" : m < 0 ? "text-ko font-semibold" : "text-muted");
/** Équivalent en journées de 8 h : « 1 j 1h30 », « 3h », vide à 0. */
const inDays = (m: number) => {
  if (!m) return "";
  const d = asBankDays(m);
  return d.days ? `${d.days} j${d.minutes ? ` ${fmtHours(d.minutes)}` : ""}` : fmtHours(d.minutes);
};
const WEEKDAYS = ["L", "M", "M", "J", "V", "S", "D"];
const days = (n: number) => `${String(n).replace(".", ",")} jour${n > 1 ? "s" : ""}`;

export default async function HourBankPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Bande d'heures" />
        <EmptyState title="Aucun établissement" />
      </>
    );
  const canManage = hasPermission(s.ctx, "team.manage");
  const today = todayParis(),
    thisYear = hourBankYear(today),
    past = sp.annee === String(thisYear - 1),
    year = past ? thisYear - 1 : thisYear,
    asOf = past ? addDays(hourBankYearStart(thisYear), -1) : today;
  const [on, list] = await Promise.all([
    hourBankEnabled(s.ctx, est.id),
    hourBankBalances(s.ctx, est.id, asOf, { includePlanned: true }),
  ]);
  const pick = typeof sp.salarie === "string" ? sp.salarie : null;
  const sel = list.find((e) => e.id === pick) ?? list.find((e) => e.weeks.length) ?? null;
  const toPost = staffToPost(list, { on, past, today });
  const back = (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <Link
        href={`/planning/bande-heures?e=${est.id}${past ? "" : `&annee=${thisYear - 1}`}`}
        className="text-sm text-muted hover:text-fg"
      >
        {past ? `Revenir à ${thisYear}` : `Voir ${thisYear - 1}`}
      </Link>
      <Link href={`/planning?e=${est.id}`} className="hidden text-sm text-muted hover:text-fg lg:inline">
        ← Retour au planning
      </Link>
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Bande d'heures"
        description={`Lissage annuel ${year} · compteurs remis à 0 au 1er janvier ${year + 1} (chaque semaine compte dans l'année de son lundi)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EstablishmentPicker
              action="/planning/bande-heures"
              establishments={scope.establishments}
              selected={est.id}
            />
            {back}
          </div>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <form
            action={toggleHourBankAction}
            className="flex items-center gap-3 rounded-tile border border-border bg-surface p-3 shadow-xs"
            data-hour-bank-toggle
          >
            <FormPending />
            <input type="hidden" name="establishmentId" value={est.id} />
            <input type="hidden" name="on" value={on ? "0" : "1"} />
            <button
              type="submit"
              disabled={!canManage}
              role="switch"
              aria-checked={on}
              aria-label={on ? "Désactiver la bande d'heures" : "Activer la bande d'heures"}
              className={cn(
                "grid shrink-0 place-items-center disabled:opacity-60",
                on ? "text-accent" : "text-border-strong",
              )}
            >
              {/* Le bouton s'agrandit à 44 px au doigt ; l'interrupteur, lui, garde sa forme (C02-159). */}
              <span className="relative block h-5 w-9 rounded-full bg-current transition-colors">
                <span
                  className={cn(
                    "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all",
                    on ? "right-0.5" : "left-0.5",
                  )}
                />
              </span>
            </button>
            <div className="text-sm">
              <p className="font-semibold">{on ? "Activée pour ce restaurant" : "Désactivée pour ce restaurant"}</p>
              <p className="text-xs text-muted">
                {on
                  ? "Salariés payés sur leur contrat ; les écarts vont au compteur."
                  : "Les heures au-delà du contrat restent des heures sup (HCR)."}
              </p>
              {/* Audit ChatGPT PEO-20 (v0.565) : condition légale rappelée à l'endroit où l'on active. */}
              <p className="mt-1 text-xs text-muted" data-hour-bank-legal>
                À activer seulement si un accord d&apos;entreprise ou de branche prévoit l&apos;aménagement du temps de
                travail sur l&apos;année (C. trav. L3121-44) : sa période et ses seuils s&apos;appliquent, à transmettre
                au comptable avec l&apos;export. La date d&apos;activation est notée au journal.
              </p>
            </div>
          </form>
          <Card>
            {!list.length ? (
              <p className="text-sm text-muted">Aucun salarié sous contrat cette année.</p>
            ) : (
              <table className={cn(tableClass, "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5")} data-hour-bank-list>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    <th className="!text-right">Contrat</th>
                    <th className="!text-right">Solde</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((e) => (
                    <tr
                      key={e.id}
                      data-hour-bank-row={e.name}
                      className={cn(sel?.id === e.id && "[&_td]:bg-surface-2/70")}
                    >
                      <td>
                        <Link
                          href={`/planning/bande-heures?e=${est.id}&salarie=${e.id}${past ? `&annee=${year}` : ""}`}
                          scroll={false}
                          className="font-medium [overflow-wrap:anywhere] hover:underline"
                        >
                          {e.name}
                        </Link>
                        <span className="block text-xs text-muted [overflow-wrap:anywhere]">{e.team}</span>
                      </td>
                      <td className="num text-right">{e.contractMinutes ? fmtHours(e.contractMinutes) : "—"}</td>
                      <td className="text-right">
                        <span className={pill(e.balance)} data-balance>
                          {signed(e.balance)}
                        </span>
                        {Math.abs(e.balance) >= 480 && (
                          <span className="block text-xs text-muted" data-balance-days>
                            soit {inDays(e.balance)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {toPost.length > 0 && (
              <div
                className="mt-4 rounded-btn border border-wait-line bg-wait-soft p-3 text-sm text-wait-deep"
                data-hour-bank-alert
              >
                {toPost.map((e) => (
                  <p key={e.id}>
                    {e.name} doit poser <b>{days(e.daysToPost)}</b> (journées de 8 h, solde {signed(e.balance)}) de{" "}
                    <span className="rounded bg-navy-tint px-1 text-xs font-bold text-accent">RB</span> récupération
                    bande d&apos;heures avant le 1er janvier.
                  </p>
                ))}
              </div>
            )}
          </Card>
        </div>
        <Card>
          <Ensuite>
            {!sel ? (
              <p className="text-sm text-muted">Aucune semaine planifiée cette année.</p>
            ) : (
              <div data-hour-bank-detail>
                <h2 className="text-lead font-semibold [overflow-wrap:anywhere]">
                  {sel.name}
                  {sel.contractMinutes ? ` · contrat ${fmtHours(sel.contractMinutes)}` : ""}
                </h2>
                <p className="mb-3 text-sm text-muted">
                  Compteur semaine par semaine ; les semaines à venir suivent le planning prévu.
                </p>
                {!sel.weeks.length ? (
                  <p className="text-sm text-muted">Aucune semaine planifiée cette année.</p>
                ) : (
                  <div className="@container overflow-x-auto">
                    <table
                      className={cn(tableClass, "@max-lg:table-cartes md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5")}
                    >
                      <thead>
                        <tr>
                          <th>Semaine</th>
                          <th>Jour par jour</th>
                          <th className="!text-right">Base</th>
                          <th className="!text-right">Heures réalisées</th>
                          <th className="!text-right">Écart</th>
                          <th className="!text-right">Solde cumulé</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sel.weeks.map((w) => (
                          <tr key={w.monday} data-week={w.label} className={cn(w.monday > today && "text-muted")}>
                            <td className="whitespace-nowrap">
                              {w.label}{" "}
                              <span className="text-xs text-muted">
                                {w.monday.slice(8)}/{w.monday.slice(5, 7)}
                              </span>
                              {w.rbDays > 0 && (
                                <span className="ml-1.5 rounded bg-navy-tint px-1 text-xs font-bold text-accent">
                                  RB{w.rbDays !== 1 ? ` ×${String(w.rbDays).replace(".", ",")}` : ""}
                                </span>
                              )}
                            </td>
                            <td className="col-span-full">
                              <div className="flex gap-1" data-week-days>
                                {w.days.map((d, i) => (
                                  <span
                                    key={d.date}
                                    title={`${d.date.slice(8)}/${d.date.slice(5, 7)}`}
                                    className={cn(
                                      "w-11 min-w-0 whitespace-nowrap rounded-md border border-border py-0.5 text-center text-xs leading-tight",
                                      d.absence && "bg-surface-2",
                                    )}
                                  >
                                    <span className="block text-xs text-muted">{WEEKDAYS[i]}</span>
                                    <span className="num block font-semibold">
                                      {d.absence && !d.done ? d.absence : d.done ? fmtHours(d.done) : "–"}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="num text-right" data-label="Base">
                              {fmtHours(w.base)}
                            </td>
                            <td className="num text-right" data-label="Heures réalisées">
                              {fmtHours(w.done)}
                            </td>
                            <td className={cn("num text-right", diffCls(w.diff))} data-label="Écart">
                              {signed(w.diff)}
                            </td>
                            <td className="text-right" data-label="Solde cumulé">
                              <span className={pill(w.balance)}>{signed(w.balance)}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <details className="mt-3 text-xs text-muted">
                  <summary className="cursor-pointer">Comment c&apos;est compté</summary>
                  <p className="mt-1">
                    Heures réalisées : validées, sinon pointées, sinon planifiées. Un congé, un arrêt ou un férié compte
                    comme fait pour la base. Une récupération RB ne compte pas : elle fait baisser le solde. Conversion
                    en jours : 1 jour = 8 h (ex. +9h = 1 j 1h). Le lissage doit être prévu par un accord collectif : à
                    vérifier avec votre comptable.
                  </p>
                </details>
              </div>
            )}
          </Ensuite>
        </Card>
      </div>
    </>
  );
}
