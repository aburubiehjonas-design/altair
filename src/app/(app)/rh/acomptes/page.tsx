import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { abovePayNote, fmtAmount, listAdvances, type AdvanceFilter } from "@/lib/services/team/payroll-deductions";
import { pluriel } from "@/lib/format/pluriel";
import { frShort } from "@/lib/team/rh";
import { todayParis } from "@/lib/web/scope";
import { Ailleurs } from "@/components/ui/ailleurs";
import { ActionForm } from "@/components/ui/action-form";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, EmptyState, Input, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { deleteDeductionAction } from "../../pointeuse/paie/deductions-actions";
import { RhShell, pickEstablishment } from "../rh-shell";
import { decideAdvanceRhAction, markAdvancePaidAction } from "../actions";

export const metadata: Metadata = { title: "RH · Acomptes" };

const MONTHS = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];
const ml = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const FILTERS: { key: AdvanceFilter; label: string }[] = [
  { key: "tous", label: "Tous" },
  { key: "a_traiter", label: "À traiter" },
  { key: "acceptes", label: "Acceptés" },
  { key: "verses", label: "Versés" },
  { key: "refuses", label: "Refusés" },
];
const btn = "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-xs font-semibold";

/** RH › Acomptes (v0.295) : demandes des salariés et acomptes saisis par la direction, suivis jusqu'au versement. */
export default async function RhAdvancesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.sensitive");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const filter = FILTERS.some((f) => f.key === sp.filtre) ? (sp.filtre as AdvanceFilter) : "tous";
  const month = typeof sp.mois === "string" && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : null;
  const { rows } = await listAdvances(s.ctx, est.id, { filter, month });
  const today = todayParis();
  const qs = (f: string, m: string | null) => `/rh/acomptes?e=${est.id}&filtre=${f}${m ? `&mois=${m}` : ""}`;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="acomptes"
      title="Acomptes"
      description="Demandes des salariés (depuis Mon espace) et acomptes saisis par la direction ; suivi jusqu'au versement. Un salarié mensualisé a droit, sur demande à partir du 16, à un premier acompte de la moitié de son salaire mensuel (L3242-1)."
    >
      <div className="mb-4 flex flex-wrap items-center gap-1.5" data-advance-filters>
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={qs(f.key, month)}
            scroll={false}
            aria-current={f.key === filter ? "page" : undefined}
            className={cn(
              "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8",
              f.key === filter
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {f.label}
          </Link>
        ))}
        <form className="ml-auto flex items-center gap-2 text-xs" action="/rh/acomptes">
          <input type="hidden" name="e" value={est.id} />
          <input type="hidden" name="filtre" value={filter} />
          <label htmlFor="a-mois" className="text-muted">
            Mois
          </label>
          <Input id="a-mois" name="mois" type="month" defaultValue={month ?? ""} className="h-8 w-40" />
          <button type="submit" className={`${btn} border border-border`}>
            Filtrer
          </button>
          {month && (
            <Link href={qs(filter, null)} className="text-muted underline">
              tous les mois
            </Link>
          )}
        </form>
      </div>
      <Ailleurs
        here={est.id}
        restaurants={scope.establishments}
        count={async (id) => (await listAdvances(s.ctx, id, { filter: "a_traiter", month: null })).rows.length}
        label={(n) => `${pluriel(n, "demande")} à traiter`}
        href={(id) => `/rh/acomptes?e=${id}&filtre=a_traiter`}
      />
      <Card>
        {!rows.length ? (
          <p className="text-sm text-muted">Aucun acompte{filter !== "tous" ? " pour ce filtre" : ""}.</p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass} data-advances>
              <thead>
                <tr>
                  {/* Largeurs posées : au-delà de 40 lignes, la suite arrive après et élargissait les colonnes (C10-073). */}
                  <th className="w-1/4">Salarié</th>
                  <th>Mois</th>
                  <th className="!text-right">Montant</th>
                  <th className="whitespace-nowrap">Demandé le</th>
                  <th className="w-1/4">Statut</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ d, firstName, lastName, granted, abovePay }) => (
                  <tr key={d.id} data-advance={`${firstName} ${lastName}`}>
                    <td>
                      <b>
                        {firstName} {lastName}
                      </b>
                      {d.note && <span className="block text-xs text-muted">« {d.note} »</span>}
                      {!d.requestedByEmployee && (
                        <span className="block text-xs text-muted">saisi par la direction</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">{ml(d.monthFrom)}</td>
                    <td className="num whitespace-nowrap text-right">{fmtAmount(d.amount)}</td>
                    <td className="num">{frShort(todayParis(d.createdAt))}</td>
                    <td data-status>
                      {d.status === "demande" ? (
                        <span>
                          <span className="font-semibold text-wait-ink">À traiter</span>
                          {granted && (
                            <span className="block text-xs text-muted" data-granted>
                              déjà {fmtAmount(granted)} accordés pour ce mois
                            </span>
                          )}
                        </span>
                      ) : d.status === "refuse" ? (
                        <span>
                          <span className="font-semibold text-ko">Refusé</span>
                          {d.decisionNote && <span className="text-muted"> ({d.decisionNote})</span>}
                        </span>
                      ) : d.paidOn ? (
                        <span className="font-semibold text-ok">Accepté · versé le {frShort(d.paidOn)}</span>
                      ) : (
                        <span className="font-semibold text-ok">
                          Accepté<span className="font-normal text-muted"> · à verser</span>
                        </span>
                      )}
                      {abovePay && (
                        <span className="block text-xs font-semibold text-warning" data-above-pay>
                          {abovePayNote(abovePay)}
                        </span>
                      )}
                    </td>
                    <td className="text-right">
                      {d.status === "demande" ? (
                        <div className="flex flex-col items-start gap-1.5 md:items-end">
                          <ActionForm
                            action={decideAdvanceRhAction}
                            hidden={{ id: d.id, accept: "1" }}
                            submit="Accepter"
                            buttonClass={`${btn} bg-ok-2 text-white`}
                            className="space-y-0"
                          />
                          <ActionForm
                            action={decideAdvanceRhAction}
                            hidden={{ id: d.id, accept: "0" }}
                            submit="Refuser"
                            buttonClass={`${btn} border border-ko-line text-ko`}
                            className="flex items-center gap-1.5"
                          >
                            <Input
                              name="note"
                              maxLength={200}
                              placeholder="Motif du refus"
                              className="h-8 w-36 text-xs"
                              aria-label="Motif du refus"
                            />
                          </ActionForm>
                        </div>
                      ) : d.status === "accepte" && !d.paidOn ? (
                        <div className="flex flex-col items-start gap-1.5 md:items-end">
                          <ActionForm
                            action={markAdvancePaidAction}
                            hidden={{ id: d.id }}
                            submit="Marquer versé"
                            buttonClass={`${btn} bg-accent text-white`}
                            className="flex items-center gap-1.5"
                          >
                            <Input
                              name="paidOn"
                              type="date"
                              defaultValue={today}
                              className="h-8 w-36 text-xs"
                              aria-label="Date du versement"
                            />
                          </ActionForm>
                          <ActionForm
                            action={deleteDeductionAction}
                            hidden={{ id: d.id, unpaidOnly: "1" }}
                            submit="Supprimer"
                            confirm="Supprimer cet acompte ? Il n'a pas été versé : il ne sera plus déduit de la paie du mois."
                            buttonClass={`${btn} text-danger`}
                            className="space-y-0"
                          />
                        </div>
                      ) : d.status === "accepte" ? (
                        <span className="inline-flex items-center gap-2">
                          <a
                            href={`/rh/acomptes/${d.id}/attestation`}
                            className={`${btn} border border-border hover:bg-surface-2`}
                          >
                            Attestation
                          </a>
                          <ActionForm
                            action={markAdvancePaidAction}
                            hidden={{ id: d.id, undo: "1" }}
                            submit="Annuler le versement"
                            confirm="Annuler le versement ? L'acompte reste accepté et redevient « à verser ». Sa date de versement est effacée."
                            buttonClass={`${btn} text-muted`}
                            className="space-y-0"
                          />
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Le salarié reçoit la réponse, puis la date du versement, dans Mon espace ; les acomptes acceptés partent dans
        l&apos;export du mois pour le comptable. « Attestation » : reçu PDF du versement, à remettre au salarié. Les
        saisies sur salaire restent dans Pointeuse › Détail de la paie.
      </p>
    </RhShell>
  );
}
