import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { LeaveError, leaveDetail } from "@/lib/services/team/leave";
import { sickReturnsTold } from "@/lib/services/team/sick-return";
import {
  ADJUSTMENT_COUNTERS,
  LEAVE_RULES_NOTE,
  LEAVE_UNITS,
  SICK_CARRY_MONTHS,
  cpDayValue,
  fmtDays,
  fmtRestHours,
  isNegative,
} from "@/lib/team/leave";
import { absenceLabel } from "@/lib/team/planning";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import {
  addAdjustmentAction,
  adoptPayslipBalanceAction,
  deleteAdjustmentAction,
  noteSickReturnAction,
} from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Détail des congés" };
const fr = (d: string) => d.split("-").reverse().join("/");
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const partLabel = (p: string) => (p === "matin" ? " (matin)" : p === "apres_midi" ? " (après-midi)" : "");

/** Les douze derniers mois terminés, le plus récent d'abord. */
function payslipMonths(today: string): string[] {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, i) => {
    const m = index - 1 - i;
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

function Stat({ label, v, hint }: { label: string; v: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1.5 text-h3 font-bold leading-none tracking-[-0.03em] text-fg",
          isNegative(v) && "text-danger",
        )}
      >
        {fmtDays(v)}
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export default async function LeaveDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("team.view");
  const { id } = await params;
  let d: Awaited<ReturnType<typeof leaveDetail>>;
  try {
    d = await leaveDetail(s.ctx, id);
  } catch (e) {
    if (e instanceof LeaveError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const { row, leaves, adjustments, today } = d;
  const { cp, rc } = row;
  const canManage = hasPermission(s.ctx, "team.manage");
  const unit = LEAVE_UNITS.find((u) => u.code === cp.unit)!;
  const periods = [...cp.periods].reverse();
  const restShown = rc.shown || rc.upcomingMin > 0 || rc.missingContractDays > 0;
  const told = row.sickReturn ? (await sickReturnsTold(s.ctx, [row.employee.id])).get(row.employee.id) : undefined;
  const toldOn = told && told.returnOn === row.sickReturn?.returnOn ? told.on : null;
  return (
    <>
      <RestaurantFiche id={row.employee.establishmentId} />
      <PageHeader
        eyebrow="RH & Planning"
        title={row.employee.name}
        meta={`${row.employee.establishment} · ${row.employee.team} · compteurs au ${fr(today)} en ${unit.label.toLowerCase()} : ${unit.hint}.`}
        actions={
          <LienIci href="/equipe/conges" className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg">
            Retour aux compteurs
          </LienIci>
        }
      />
      {!cp.eligible ? (
        <Alert tone="info" title="Pas d'acquisition de congés payés dans ALTAIR">
          {row.contractKind === "extra"
            ? "Contrat d'extra : l'indemnité de congés payés (10 %) est en principe versée avec chaque contrat."
            : "Aucun contrat ouvrant droit aux congés n'est enregistré sur la fiche."}
        </Alert>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-6" data-leave-detail>
            <Stat label="Acquis N-1" v={cp.acquiredPrev} />
            <Stat label="Pris N-1" v={cp.takenPrev} />
            <Stat label="Solde N-1" v={cp.balancePrev} />
            <Stat
              label="Acquis N"
              v={cp.acquiredCur}
              hint={cp.countedThrough ? `jusqu'au ${fr(cp.countedThrough)}` : undefined}
            />
            <Stat label="Pris N" v={cp.takenCur} />
            <Stat label="Solde N" v={cp.balanceCur} />
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Stat label="Solde total" v={cp.total} />
            <Stat label="CP posés à venir" v={cp.upcoming} />
            <Stat label="Solde prévisionnel" v={cp.projected} hint="après les CP déjà posés" />
          </div>
          {isNegative(cp.total) && (
            <Alert tone="danger" title="Solde négatif">
              Plus de jours pris que de jours acquis : à régulariser avec le cabinet de paie (congés par anticipation ou
              retenue).
            </Alert>
          )}

          {cp.toConfirm && (
            <Alert tone="warning" title="Solde N-1 à confirmer">
              {fmtDays(cp.balancePrev)} de reliquat, soit plus d&apos;une année de droits : les congés pris avant
              l&apos;arrivée dans ALTAIR manquent sans doute.{" "}
              {canManage && (
                <a href="#solde-bulletin" className="font-semibold underline">
                  Reprendre les soldes du dernier bulletin
                </a>
              )}
            </Alert>
          )}
          {cp.settledOn && (
            <Alert tone="info" title="Compteurs repartis de zéro à la réembauche">
              Le contrat précédent s&apos;est terminé le {fr(cp.settledOn)} : ses congés non pris sont en principe payés
              avec le solde de tout compte. S&apos;ils ont été conservés, ajoutez-les plus bas comme reprise.
            </Alert>
          )}

          {row.splitLeave && (
            <div id="fractionnement" className="scroll-mt-24">
              <Alert
                tone="info"
                title={`Fractionnement : ${pluriel(row.splitLeave.extra, "jour")} de congés en plus à vérifier`}
              >
                Au moins 12 jours de suite pris avant le 31 octobre, puis {fmtDays(row.splitLeave.winter)} ouvrables
                posés entre le {fr(row.splitLeave.from)} et le {fr(row.splitLeave.to)}, 5e semaine non comprise (C.
                trav. art. L3141-23). Ces jours ne sont pas dans le solde. Un accord d&apos;entreprise ou une
                renonciation écrite du salarié peut les écarter.
                {canManage &&
                  " S'ils sont dus, ajoutez-les plus bas, dans Reprises et corrections, avec le motif « Fractionnement »."}
              </Alert>
            </div>
          )}

          {row.sickReturn && (
            <div id="retour-arret" className="scroll-mt-24">
              <Alert
                tone={toldOn ? "success" : "warning"}
                title={
                  toldOn
                    ? `Retour d'arrêt : information donnée au salarié, notée le ${fr(toldOn)}`
                    : `Retour d'arrêt : informer le salarié avant le ${fr(row.sickReturn.informBy)}`
                }
              >
                Arrêt du {fr(row.sickReturn.from)} au {fr(row.sickReturn.to)}. Dans le mois qui suit la reprise, le
                salarié doit connaître son nombre de jours de congés ({fmtDays(cp.total)}) et la date jusqu&apos;à
                laquelle il peut les prendre : les congés que l&apos;arrêt l&apos;a empêché de prendre se reportent sur{" "}
                {SICK_CARRY_MONTHS} mois à compter de cette information (C. trav. art. L3141-19-1 et L3141-19-3).
                S&apos;il a accès à son espace salarié, il l&apos;y voit ; un courrier ou le bulletin de paie le
                confirme.
              </Alert>
              {canManage && (
                <div className="mt-2">
                  <ActionForm
                    key={toldOn ?? "a-faire"}
                    action={noteSickReturnAction}
                    hidden={{ employeeId: row.employee.id, fait: toldOn ? "non" : "oui" }}
                    submit={toldOn ? "Annuler cette note" : "C'est fait"}
                    buttonClass={buttonClass(toldOn ? "ghost" : "primary", "md")}
                  />
                </div>
              )}
            </div>
          )}

          {periods.map((p) => {
            // Sans arrêt ni congé sans solde, la colonne « Jours réduits » ne porterait que des tirets (C02-206).
            const reduced = p.months.some((m) => m.reducedDays !== "0.00");
            return (
              <Card key={p.start}>
                <CardTitle hint={p.closed ? "période close" : "période en cours"}>
                  Acquisition du {fr(p.start)} au {fr(p.end)}
                </CardTitle>
                <div className="overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th>Mois</th>
                        <th>Jours retenus</th>
                        {reduced && <th>Jours réduits</th>}
                        <th>Acquis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.months.map((m) => (
                        <tr key={m.month}>
                          <td>{monthLabel(m.month)}</td>
                          <td className="tabular-nums">
                            {m.eligibleDays.replace(/\.00$/, "").replace(".", ",")} / {m.days}
                          </td>
                          {reduced && (
                            <td className="tabular-nums">
                              {m.reducedDays === "0.00" ? "—" : m.reducedDays.replace(".", ",")}
                            </td>
                          )}
                          <td className="tabular-nums">{fmtDays(m.acquired)}</td>
                        </tr>
                      ))}
                      {!p.months.length && (
                        <tr>
                          <td colSpan={reduced ? 4 : 3} className="text-muted">
                            Aucun mois terminé couvert par un contrat.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </PhoneTable>
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  <li>
                    Acquis sur la période : <strong>{fmtDays(p.acquired)}</strong>
                    {p.rounded && <> (calcul {fmtDays(p.acquiredRaw)}, arrondi à l&apos;entier supérieur)</>}
                    {p.capped && <> (plafonné)</>}
                    {p.adjustmentsCur !== "0.00" && <> dont reprises {fmtDays(p.adjustmentsCur)}</>}
                  </li>
                  <li>
                    Solde N-1 disponible pendant la période : {fmtDays(p.availablePrev)}
                    {p.adjustmentsPrev !== "0.00" && <> dont reprises {fmtDays(p.adjustmentsPrev)}</>}
                  </li>
                  <li>
                    CP pris : {fmtDays(p.takenFromPrev)} sur N-1, {fmtDays(p.takenFromCur)} sur N
                  </li>
                  {p.closed && (
                    <li>
                      Reporté sur la période suivante :{" "}
                      <strong className={cn(isNegative(p.carriedOut) && "text-danger")}>{fmtDays(p.carriedOut)}</strong>{" "}
                      <span className="text-xs text-muted">
                        (un reliquat non pris au 31 mai est en principe perdu, sauf report : à valider)
                      </span>
                    </li>
                  )}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle hint="d'après le planning (demandes acceptées comprises)">Congés et absences comptés</CardTitle>
          {!leaves.length ? (
            <p className="text-sm text-muted">
              Aucun CP, repos compensateur, congé sans solde ni arrêt maladie au planning sur les deux dernières
              périodes.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
              {leaves.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span>
                    {fr(a.date)} · {absenceLabel(a.kind)}
                    {partLabel(a.part)}
                  </span>
                  <span className="text-xs text-muted">
                    {a.kind === "conge_paye"
                      ? cpDayValue(a, cp.unit).isZero()
                        ? "non décompté (jour non ouvrable)"
                        : `${fmtDays(cpDayValue(a, cp.unit).toFixed(2))}${a.date > today ? " · à venir" : ""}`
                      : a.kind === "recuperation"
                        ? "repos compensateur"
                        : a.kind === "sans_solde"
                          ? "réduit l'acquisition"
                          : "acquisition réduite (2 j/mois)"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle
            hint={rc.enabled ? "heures sup converties en repos" : restShown ? "heures sup payées (réglage)" : undefined}
          >
            Repos compensateur
          </CardTitle>
          {!restShown ? (
            <p className="text-sm text-muted" data-repos-sans-objet>
              Aucun repos à compter : les heures supplémentaires sont payées dans ce restaurant.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <p>
                Acquis
                <br />
                <strong className="tabular-nums">{fmtRestHours(rc.acquiredMin)}</strong>
              </p>
              <p>
                Reprises
                <br />
                <strong className="tabular-nums">{fmtRestHours(rc.adjustmentsMin)}</strong>
              </p>
              <p>
                Pris
                <br />
                <strong className="tabular-nums">{fmtRestHours(rc.takenMin)}</strong>
              </p>
              <p>
                Solde
                <br />
                <strong className={cn("tabular-nums", rc.balanceMin < 0 && "text-danger")}>
                  {fmtRestHours(rc.balanceMin)}
                </strong>
                {rc.upcomingMin > 0 && (
                  <span className="block text-xs text-muted">{fmtRestHours(rc.upcomingMin)} posées à venir</span>
                )}
              </p>
            </div>
          )}
          {rc.missingContractDays > 0 && (
            <p className="mt-2 text-xs text-warning">
              {pluriel(rc.missingContractDays, "jour")} de repos compensateur sans durée hebdomadaire au contrat : non
              décomptés (Donnée manquante).
            </p>
          )}
          {rc.weeks.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">Semaines créditées ({rc.weeks.length})</summary>
              <ul className="mt-2 divide-y divide-border">
                {rc.weeks
                  .slice()
                  .reverse()
                  .map((w) => (
                    <li key={w.monday} className="flex justify-between py-1">
                      <span>
                        Semaine du {fr(w.monday)} · {fmtRestHours(w.workedMin)} travaillées
                      </span>
                      <span className="tabular-nums">+{fmtRestHours(w.creditMin)}</span>
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <CardTitle hint="secours : solde repris d'un ancien logiciel ou d'un bulletin, régularisation">
          Reprises et corrections
        </CardTitle>
        {adjustments.length > 0 && (
          <ul className="mb-4 divide-y divide-border text-sm">
            {adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Badge>{ADJUSTMENT_COUNTERS.find((c) => c.code === a.counter)?.label}</Badge> {fr(a.effectiveDate)} ·{" "}
                  <strong className="tabular-nums">{a.amount.replace(".", ",")}</strong> · {a.reason}
                </span>
                {canManage && (
                  <ActionForm
                    action={deleteAdjustmentAction}
                    hidden={{ id: a.id, employeeId: row.employee.id }}
                    submit="Supprimer"
                    confirm="Supprimer cette reprise ? Le solde de congés est recalculé sans elle. Pour la remettre, il faudra la saisir à nouveau."
                    className="space-y-0"
                    buttonClass="text-xs text-muted hover:text-danger"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && cp.eligible && (
          <div id="solde-bulletin" className="mb-5 scroll-mt-24 rounded-xl border border-border bg-surface-2/60 p-4">
            <h3 className="text-sm font-semibold text-fg">Reprendre les soldes d&apos;un bulletin de paie</h3>
            <p className="mb-3 mt-1 text-xs text-muted">
              Recopiez les deux soldes de congés du bulletin, en {unit.label.toLowerCase()} : ALTAIR calcule
              l&apos;écart.
            </p>
            <ActionForm
              action={adoptPayslipBalanceAction}
              hidden={{ employeeId: row.employee.id }}
              submit="Reprendre ces soldes"
              className="grid gap-3 sm:grid-cols-4 sm:items-end"
            >
              <div>
                <Label htmlFor="pb-m">Mois du bulletin</Label>
                <Select id="pb-m" name="month">
                  {payslipMonths(today).map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label
                  htmlFor="pb-p"
                  aide="La ligne « CP N-1 » du bulletin de paie : les congés déjà gagnés et pas encore pris."
                >
                  Solde N-1 (jours)
                </Label>
                <Input id="pb-p" name="balancePrev" inputMode="decimal" placeholder="12,5" required />
              </div>
              <div>
                <Label
                  htmlFor="pb-c"
                  aide="La ligne « CP N » du bulletin de paie : les congés que le salarié est en train de gagner."
                >
                  Solde N (jours)
                </Label>
                <Input id="pb-c" name="balanceCur" inputMode="decimal" placeholder="10" required />
              </div>
            </ActionForm>
          </div>
        )}
        {canManage && cp.eligible && (
          <h3 className="mb-3 text-sm font-semibold text-fg">Ajouter ou retirer un nombre précis</h3>
        )}
        {canManage ? (
          <ActionForm
            action={addAdjustmentAction}
            hidden={{ employeeId: row.employee.id }}
            submit="Ajouter"
            reset
            className="grid gap-3 sm:grid-cols-4 sm:items-end"
          >
            <div>
              <Label
                htmlFor="adj-c"
                aide="Le solde à corriger. « N-1 » : les congés déjà gagnés, à prendre maintenant. « N » : ceux que le salarié est en train de gagner."
              >
                Compteur
              </Label>
              <Select id="adj-c" name="counter" defaultValue="cp_n1">
                {ADJUSTMENT_COUNTERS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="adj-d">Date</Label>
              <Input id="adj-d" name="effectiveDate" type="date" defaultValue={today} required />
            </div>
            <div>
              <Label htmlFor="adj-a">Nombre (négatif pour retirer)</Label>
              <Input id="adj-a" name="amount" inputMode="decimal" placeholder="12,5" required />
            </div>
            <div>
              <Label htmlFor="adj-r">Motif</Label>
              <Input id="adj-r" name="reason" placeholder="Reprise du solde au 30/11" required maxLength={300} />
            </div>
          </ActionForm>
        ) : (
          !adjustments.length && <p className="text-sm text-muted">Aucune reprise.</p>
        )}
        <p className="mt-3 text-xs text-muted">
          Une reprise CP N-1 s&apos;ajoute au solde N-1 de la période qui contient sa date ; une reprise CP N à
          l&apos;acquis N. {LEAVE_RULES_NOTE}
        </p>
      </Card>
    </>
  );
}
