import { deNom } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  asBankDays,
  hourBankBalances,
  hourBankEnabled,
  hourBankYear,
  hourBankYearStart,
} from "@/lib/services/team/hour-bank";
import { addDays, fmtHours } from "@/lib/team/planning";
import { frDate, frShort } from "@/lib/team/rh";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { correctBankAction, deleteBankAdjustmentAction, reportBankAction } from "../actions";

export const metadata: Metadata = { title: "RH · Bande d'heures" };

const signed = (m: number) => (m === 0 ? "0 h" : `${m > 0 ? "+" : "−"}${fmtHours(Math.abs(m))}`);
const tone = (m: number) => (Math.abs(m) < 30 ? "text-fg" : m > 0 ? "text-ok" : "text-ko");
const inDays = (m: number) => {
  const d = asBankDays(m);
  return d.days ? `${d.days} j${d.minutes ? ` ${fmtHours(d.minutes)}` : ""}` : "";
};
/** Heures saisissables (« 17 », « -6 », « 1h30 ») à partir de minutes. */
const asInput = (m: number) =>
  `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? `h${String(Math.abs(m) % 60).padStart(2, "0")}` : ""}`;
const btn = "inline-flex h-8 whitespace-nowrap items-center rounded-full px-3 text-xs font-semibold";

/** RH › Bande d'heures (v0.295) : solde de chacun, en heures et en journées de 8 h ; corriger ou reporter sur l'année suivante. */
export default async function RhHourBankPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis(),
    thisYear = hourBankYear(today),
    // L'année précédente reste ouverte : dernières heures validées en janvier, solde oublié à reporter.
    past = sp.annee === String(thisYear - 1),
    year = past ? thisYear - 1 : thisYear,
    asOf = past ? addDays(hourBankYearStart(thisYear), -1) : today;
  const canManage = hasPermission(s.ctx, "team.manage");
  const [on, list] = await Promise.all([
    hourBankEnabled(s.ctx, est.id),
    hourBankBalances(s.ctx, est.id, asOf, { includePlanned: true }),
  ]);
  // Premier trimestre : soldes de l'an dernier ni soldés ni reportés.
  const forgotten =
    on && !past && today.slice(5) < "04-01" && Number(today.slice(0, 4)) === thisYear
      ? (await hourBankBalances(s.ctx, est.id, addDays(hourBankYearStart(thisYear), -1), {}))
          .map((e) => ({ name: e.name, minutes: e.projected - (e.reportedOut ?? 0) }))
          .filter((e) => Math.abs(e.minutes) >= 30)
      : [];
  const yq = past ? `&annee=${year}` : "";
  const open = typeof sp.salarie === "string" ? sp.salarie : null;
  const mode = sp.action === "reporter" ? "reporter" : sp.action === "corriger" ? "corriger" : null;
  const sel = list.find((e) => e.id === open) ?? null;
  const link = (id: string, action: string) =>
    `/rh/bande-heures?e=${est.id}&salarie=${id}&action=${action}${yq}#panneau`;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="bande"
      title="Bande d'heures (lissage)"
      description="Solde en cours de chacun, en heures et en journées de 8 h ; corriger ou reporter sur l'année suivante."
    >
      {!on && (
        <p className="mb-4 rounded-xl border border-border bg-surface-2/60 p-3 text-sm" data-bank-off>
          La bande d&apos;heures est désactivée pour ce restaurant.{" "}
          <Link href={`/planning/bande-heures?e=${est.id}`} className="font-semibold underline">
            L&apos;activer
          </Link>{" "}
          (les corrections et reports restent possibles).
        </p>
      )}
      {forgotten.length > 0 && (
        <p
          className="mb-4 rounded-xl border border-wait-line bg-wait-soft p-3 text-sm text-wait-deep"
          data-bank-forgotten
        >
          Soldes de {thisYear - 1} pas encore reportés :{" "}
          {forgotten
            .slice(0, 6)
            .map((e) => `${e.name} (${signed(e.minutes)})`)
            .join(", ")}
          {forgotten.length > 6 ? ` et ${forgotten.length - 6} de plus` : ""}.{" "}
          <Link href={`/rh/bande-heures?e=${est.id}&annee=${thisYear - 1}`} className="font-semibold underline">
            Voir {thisYear - 1}
          </Link>
        </p>
      )}
      <p className="mb-3 text-sm">
        <Link
          href={`/rh/bande-heures?e=${est.id}${past ? "" : `&annee=${thisYear - 1}`}`}
          className="font-semibold underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          data-bank-year
        >
          {past ? `Revenir à ${thisYear}` : `Voir ${thisYear - 1}`}
        </Link>
      </p>
      <Card>
        {!list.length ? (
          <p className="text-sm text-muted">Aucun salarié sous contrat cette année.</p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass} data-rh-bank>
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th className="!text-right">Contrat</th>
                  <th className="!text-right">Solde au {frShort(asOf)}</th>
                  <th className="!text-right">{past ? `Fin ${year}, après report` : "Avec le planning de l'année"}</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((e) => {
                  const yearEnd = e.projected - (e.reportedOut ?? 0);
                  return (
                    <tr key={e.id} data-bank-row={e.name}>
                      <td>
                        <Link
                          href={`/planning/bande-heures?e=${est.id}&salarie=${e.id}${yq}`}
                          className="font-medium hover:underline"
                        >
                          {e.name}
                        </Link>
                        {e.opening !== 0 && (
                          <span className="block text-xs text-muted">
                            dont {signed(e.opening)} reporté de {year - 1}
                          </span>
                        )}
                        {e.reportedOut !== null && (
                          <span className="block text-xs text-navy-2" data-reported>
                            {signed(e.reportedOut)} reporté sur {year + 1}
                          </span>
                        )}
                      </td>
                      <td className="num text-right">{e.contractMinutes ? fmtHours(e.contractMinutes) : "—"}</td>
                      <td className={cn("num text-right font-semibold", tone(e.balance))} data-balance>
                        {signed(e.balance)}
                        {inDays(e.balance) && <span className="font-normal text-muted"> ({inDays(e.balance)})</span>}
                      </td>
                      <td className={cn("num text-right font-semibold", tone(yearEnd))} data-year-end>
                        {Math.abs(yearEnd) < 30 ? "0 h ✓" : signed(yearEnd)}
                      </td>
                      <td className="col-span-full whitespace-nowrap text-right">
                        {canManage && (
                          <span className="inline-flex gap-2">
                            <Link
                              href={link(e.id, "corriger")}
                              className={`${btn} border border-border bg-surface hover:bg-surface-2`}
                            >
                              Corriger
                            </Link>
                            {Math.abs(yearEnd) >= 30 && e.reportedOut === null && (
                              <Link href={link(e.id, "reporter")} className={`${btn} bg-accent text-white`}>
                                Reporter sur {year + 1}
                              </Link>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </PhoneTable>
          </div>
        )}
        {canManage &&
          sel &&
          mode &&
          (() => {
            const yearEnd = sel.projected - (sel.reportedOut ?? 0);
            return (
              <div
                id="panneau"
                className="mt-4 rounded-tile border border-border bg-surface-2/40 p-4"
                data-bank-panel={mode}
              >
                {mode === "reporter" ? (
                  <>
                    <p className="mb-2 font-semibold">Reporter le solde {deNom(sel.name)}</p>
                    <div className="mb-3 flex flex-wrap gap-2 text-sm">
                      <span className="rounded-btn border-2 border-accent px-3 py-1.5 font-semibold">
                        Reporter {signed(yearEnd)} sur {year + 1}
                      </span>
                      <Link
                        href={`/rh/bande-heures?e=${est.id}${yq}`}
                        className="rounded-btn border border-border px-3 py-1.5 hover:bg-surface-2"
                      >
                        Garder pour {year} (à poser en RB)
                      </Link>
                    </div>
                    <ActionForm
                      action={reportBankAction}
                      hidden={{ establishmentId: est.id, employeeId: sel.id, year: String(year) }}
                      submit="Enregistrer"
                      className="flex flex-wrap items-end gap-3"
                    >
                      <div>
                        <Label htmlFor="r-h" required>
                          Heures reportées
                        </Label>
                        <Input id="r-h" name="hours" defaultValue={asInput(yearEnd)} className="w-28" />
                      </div>
                      <div className="min-w-[min(16rem,100%)] flex-1">
                        <Label htmlFor="r-m" required>
                          Motif
                        </Label>
                        <Input id="r-m" name="reason" maxLength={300} placeholder="Ex. rush des fêtes" />
                      </div>
                    </ActionForm>
                  </>
                ) : (
                  <>
                    <p className="mb-2 font-semibold">Corriger le compteur {deNom(sel.name)}</p>
                    <ActionForm
                      action={correctBankAction}
                      hidden={{ establishmentId: est.id, employeeId: sel.id }}
                      submit="Enregistrer"
                      reset
                      className="flex flex-wrap items-end gap-3"
                    >
                      <div>
                        <Label htmlFor="c-h" required>
                          Heures (+ ajoute, − retire)
                        </Label>
                        <Input id="c-h" name="hours" placeholder="+3 ou -1h30" className="w-36" />
                      </div>
                      <div>
                        <Label htmlFor="c-d">Date</Label>
                        <Input id="c-d" name="date" type="date" defaultValue={past ? `${year}-12-31` : today} />
                      </div>
                      <div className="min-w-[min(16rem,100%)] flex-1">
                        <Label htmlFor="c-m" required>
                          Motif
                        </Label>
                        <Input
                          id="c-m"
                          name="reason"
                          maxLength={300}
                          placeholder="Ex. heures du bulletin de novembre"
                        />
                      </div>
                    </ActionForm>
                  </>
                )}
                {sel.adjustments.length > 0 && (
                  <ul className="mt-4 divide-y divide-border text-sm" data-bank-adjustments>
                    {sel.adjustments.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>
                          {a.kind === "report" ? `Report sur ${year + 1}` : `Correction du ${frDate(a.effectiveDate)}`}{" "}
                          · <b>{signed(a.minutes)}</b> · {a.reason}
                        </span>
                        <ActionForm
                          action={deleteBankAdjustmentAction}
                          hidden={{ id: a.id }}
                          submit="Annuler"
                          confirm="Annuler cette ligne ? Ses heures sont retirées du compteur du salarié. Pour la remettre, il faudra la saisir à nouveau."
                          buttonClass={`${btn} text-ko`}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Corriger = ajouter ou retirer des heures (motif obligatoire, journal). Le report repart au 1er janvier avec ce
        solde au lieu de 0 ; chaque semaine compte en entier dans l&apos;année de son lundi. Il figure dans
        l&apos;export comptable. Une journée de récupération (RB) vaut 8 h.
      </p>
    </RhShell>
  );
}
