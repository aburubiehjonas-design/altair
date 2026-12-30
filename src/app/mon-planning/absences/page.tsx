import Link from "next/link";
import { ChevronRight, Wallet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import {
  REQUEST_STATUS_LABEL,
  requestableFor,
  myAbsenceRequests,
  myPlannedShifts,
} from "@/lib/services/team/employee-demandes";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { contractDates, myEmployee } from "@/lib/services/team/my-employee";
import { myLeaveBalance } from "@/lib/services/team/leave";
import { myHolidayRights } from "@/lib/services/team/holiday-rights";
import { addDays, ABSENCE_PARTS, absenceLabel } from "@/lib/team/planning";
import {
  LEAVE_UNITS,
  SICK_CARRY_MONTHS,
  cpCounted,
  cpDaysBetween,
  fmtDays,
  fmtRestHours,
  isNegative,
} from "@/lib/team/leave";
import { debutDe, leaveHalfDays } from "@/lib/team/leave-holidays";
import { leftOn } from "@/lib/team/hr";
import { toDecimal } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { WaitingLine } from "@/components/team/my-space/waiting-line";
import { FoldedList } from "@/components/team/my-space/folded-list";
import { isRecent, topFirst } from "@/components/team/my-space/recent-first";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { mySickNotes } from "@/lib/services/team/arrets-envoyes";
import { MesArrets } from "./mes-arrets";
import { LeaveCount } from "./leave-count";
import { FeriesEtNuits } from "./feries-et-nuits";
import { cancelMyRequestAction, requestMyAbsenceAction } from "../espace-actions";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { myDateField, myQuiet, mySubmit } from "@/components/team/my-space/styles";

export const metadata = { title: "Absences" };
const day = (d: string) => d.split("-").reverse().join("/");
const STATUS_TONE: Record<string, "warning" | "success" | "danger" | "neutral"> = {
  en_attente: "warning",
  acceptee: "success",
  refusee: "danger",
  annulee: "neutral",
};
const card = "rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs";

/** « Mon espace », onglet Absences (v0.276) : solde de congés, demande d'absence et ses réponses, acompte. */
export default async function MyAbsences() {
  const s = await requirePage("self.view");
  const me = await myEmployee(s.ctx);
  if (!me) return <NotLinked title="Absences" />;
  const [requests, leave, contracts, rights, planned, sickNotes] = await Promise.all([
    myAbsenceRequests(s.ctx),
    myLeaveBalance(s.ctx),
    contractDates(s.ctx.organizationId, me.id),
    myHolidayRights(s.ctx),
    myPlannedShifts(s.ctx, me),
    mySickNotes(s.ctx, me),
  ]);
  // Contrat terminé et aucun autre à venir : toute demande serait refusée, autant le dire à la place du formulaire.
  const left = leftOn(contracts, todayParis());
  // Fin saisie, sans contrat ensuite : ce que deviennent les congés restants (tour 187).
  const ends =
    contracts.length > 0 && contracts.every((c) => c.endDate)
      ? contracts
          .map((c) => c.endDate!)
          .sort()
          .at(-1)!
      : null;
  const showLeave = !!leave && (leave.cp.eligible || leave.rc.shown);
  return (
    <>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Absences</h1>
      {/* Côte à côte sur grand écran seulement : sur tablette, le type, la durée et les dates étaient coupés. */}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <div className="space-y-4">
          {showLeave && leave && (
            <section className={card} data-my-leave>
              {leave.cp.eligible && (
                <>
                  <p className="text-xs font-medium text-muted">Congés disponibles</p>
                  <p
                    className={`num mt-1 text-h1 font-bold leading-none tracking-[-0.03em] ${isNegative(leave.cp.total) ? "text-danger" : "text-accent"}`}
                  >
                    {fmtDays(leave.cp.total)}
                  </p>
                  <dl className="mt-3 divide-y divide-border text-sm">
                    <div className="flex justify-between py-1.5">
                      <dt>
                        Reste de l&apos;an dernier (N-1)
                        <span className="block text-xs text-muted">
                          acquis avant le {day(leave.cp.periodStart)}, à prendre en premier
                        </span>
                      </dt>
                      <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.balancePrev)}</dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt>
                        Reste de cette année (N)
                        <span className="block text-xs text-muted">acquis depuis le {day(leave.cp.periodStart)}</span>
                      </dt>
                      <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.balanceCur)}</dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt>Après les congés déjà posés</dt>
                      <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.projected)}</dd>
                    </div>
                  </dl>
                </>
              )}
              {ends && leave.cp.eligible && (
                <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-sm text-fg" data-conges-fin-contrat>
                  Votre contrat {ends < todayParis() ? "s'est terminé" : "se termine"} le {day(ends)}.{" "}
                  {/* Des mois restent à acquérir quand la fin est loin : le solde négatif d'aujourd'hui ne dit rien du dernier jour. */}
                  {isNegative(leave.cp.projected) && ends <= addDays(todayParis(), 31)
                    ? `Vos congés dépassent vos droits de ${fmtDays(leave.cp.projected.replace("-", ""))} : parlez-en avec votre responsable avant votre dernier salaire.`
                    : "Les congés acquis et non pris sont payés avec votre dernier salaire."}
                </p>
              )}
              {leave.cp.toConfirm && (
                <p className="mt-2 text-xs text-warning" data-solde-a-confirmer>
                  Solde à confirmer avec votre responsable : des congés pris avant l&apos;arrivée dans ALTAIR peuvent
                  manquer.
                </p>
              )}
              {leave.rc.shown && (
                <p className="mt-2 flex justify-between text-sm">
                  <span>Repos compensateur</span>
                  <strong className={leave.rc.balanceMin < 0 ? "text-danger" : ""}>
                    {fmtRestHours(leave.rc.balanceMin)}
                  </strong>
                </p>
              )}
              {leave.sickReturn && leave.cp.eligible && (
                <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-sm text-fg" data-sick-return>
                  Après votre arrêt du {day(leave.sickReturn.from)}
                  {leave.sickReturn.to !== leave.sickReturn.from && ` au ${day(leave.sickReturn.to)}`}, il vous reste{" "}
                  <strong>{fmtDays(leave.cp.total)}</strong> de congés. Ceux que l&apos;arrêt vous a empêché de prendre
                  restent à prendre pendant {SICK_CARRY_MONTHS} mois, au moins jusqu&apos;au{" "}
                  {day(leave.sickReturn.carryAtLeastUntil)}.
                </p>
              )}
              <p className="mt-2 text-xs text-muted">
                Comptés en {LEAVE_UNITS.find((u) => u.code === leave.settings.cpUnit)?.label.toLowerCase()} (
                {leave.settings.cpUnit === "ouvrables" ? "du lundi au samedi" : "du lundi au vendredi"}). C&apos;est une
                estimation : le vrai chiffre est sur votre bulletin de paie.
              </p>
            </section>
          )}
          {rights && <FeriesEtNuits r={rights} className={card} />}
          <Link href="/mon-planning/acompte" className={`${card} flex items-center gap-3 hover:border-border-strong`}>
            <span
              aria-hidden
              className="grid h-10 w-9 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent"
            >
              <Wallet className="h-4 w-4" />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-semibold text-fg">Demander un acompte</span>
              <span className="block text-xs text-muted">Une avance sur votre salaire du mois</span>
            </span>
            <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
          </Link>
        </div>

        <section className={card}>
          <h2 className="mb-3 text-body font-bold text-fg">Demander une absence</h2>
          {left ? (
            <p className="text-sm text-muted" data-contract-ended>
              Votre contrat s&apos;est terminé le {day(left)} : il n&apos;y a plus d&apos;absence à demander. Pour toute
              question, parlez-en à votre responsable.
            </p>
          ) : (
            <ActionForm
              action={requestMyAbsenceAction}
              submit="Envoyer la demande"
              uneFois
              pending="Envoi…"
              reset
              className="space-y-3"
              buttonClass={mySubmit}
            >
              <div className="grid grid-cols-2 gap-3">
                {/* R2-03 (v0.776) : type et durée sur toute la largeur du téléphone (« Toute la journée » était coupé). */}
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="ab-kind" required>
                    Type
                  </Label>
                  <Select id="ab-kind" name="kind" defaultValue="conge_paye">
                    {requestableFor(rights).map((k) => (
                      <option key={k.code} value={k.code}>
                        {k.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="ab-part">Durée</Label>
                  <Select id="ab-part" name="part" defaultValue="journee">
                    {ABSENCE_PARTS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {k.label}
                      </option>
                    ))}
                  </Select>
                </div>
                {/* v0.679 : min-w-0, sinon le champ date d'iOS sort de l'écran. */}
                <div className="min-w-0">
                  <Label htmlFor="ab-start" required>
                    Du
                  </Label>
                  <Input
                    id="ab-start"
                    name="startDate"
                    type="date"
                    min={todayParis()}
                    required
                    className={myDateField}
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="ab-end">Au (inclus)</Label>
                  <Input id="ab-end" name="endDate" type="date" min={todayParis()} className={myDateField} />
                </div>
              </div>
              <LeaveCount
                unit={leave?.cp.eligible ? leave.settings.cpUnit : null}
                department={leave?.department ?? null}
                planned={planned}
                forecast={(leave?.forecast ?? []).map((f) => ({
                  month: f.month,
                  half: toDecimal(f.projected).times(2).floor().toNumber(),
                  text: fmtDays(f.projected),
                  quand: debutDe(f.month, todayParis()),
                }))}
                left={
                  // Solde à confirmer avec le responsable : pas de comparaison sur un chiffre incertain.
                  !leave?.cp.eligible || leave.cp.toConfirm
                    ? null
                    : {
                        half: toDecimal(leave.cp.projected).times(2).floor().toNumber(),
                        text: fmtDays(leave.cp.projected),
                        waiting: requests
                          .filter(
                            (r) => r.status === "en_attente" && r.kind === "conge_paye" && r.endDate >= todayParis(),
                          )
                          .reduce((n, r) => n + leaveHalfDays(r, leave.settings.cpUnit), 0),
                      }
                }
              />
              <div>
                <Label htmlFor="ab-comment">Message</Label>
                <Input id="ab-comment" name="comment" maxLength={500} placeholder="Facultatif" />
              </div>
            </ActionForm>
          )}
          {/* La maladie n'est pas dans les types à demander : rien ne disait où envoyer son arrêt (tour 120). */}
          <p className="mt-2 text-xs text-muted" data-arret-maladie>
            Malade ? Appelez votre responsable, puis{" "}
            <Link
              href="/mon-planning/documents#envoyer"
              className="-my-3 inline-flex min-h-11 items-center font-medium text-accent"
            >
              envoyez votre arrêt
            </Link>
          </p>
          <MesArrets notes={sickNotes} unit={leave?.cp.eligible ? leave.settings.cpUnit : null} />
          <h3 className="mb-1 mt-5 text-sm font-bold text-fg">Mes demandes</h3>
          {requests.length ? (
            <FoldedList>
              {topFirst(
                requests,
                (r) => r.status === "en_attente" || r.removedDays.length > 0 || isRecent(r.decidedAt),
              ).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0">
                    {absenceLabel(r.kind)} ·{" "}
                    {r.startDate === r.endDate ? day(r.startDate) : `du ${day(r.startDate)} au ${day(r.endDate)}`}
                    {r.part !== "journee" ? ` (${r.part === "matin" ? "matin" : "après-midi"})` : ""}
                    {r.kind === "conge_paye" && leave?.cp.eligible && (
                      // « 4 j » d'un seul tenant : sur un petit téléphone, le « j » passait seul à la ligne.
                      <span className="whitespace-nowrap text-muted">
                        {" "}
                        ·{" "}
                        {fmtDays(
                          r.postedDays
                            ? cpCounted(r.postedDays, leave.settings.cpUnit).toString()
                            : cpDaysBetween(r, leave.settings.cpUnit),
                        )}
                      </span>
                    )}
                    {r.removedDays.length > 0 && (
                      <span className="block text-xs text-warning" data-conge-retire>
                        {r.removedDays.length === 1
                          ? `Le ${day(r.removedDays[0]!)} n'est plus au planning : voyez avec votre responsable.`
                          : `${r.removedDays.length} jours ne sont plus au planning : voyez avec votre responsable.`}
                      </span>
                    )}
                    {/* Malade pendant ses congés : « 3 j » pour une semaine demandée, sans un mot d'explication (tour 214). */}
                    {leave?.cp.eligible && cpCounted(r.sickDays, leave.settings.cpUnit).gt(0) && (
                      <span className="block text-xs text-muted" data-conge-malade>
                        {fmtDays(cpCounted(r.sickDays, leave.settings.cpUnit).toString())} en arrêt, sans toucher à
                        votre solde de congés.
                      </span>
                    )}
                    {r.status === "en_attente" && <WaitingLine sentAt={r.createdAt} lastDay={r.endDate} />}
                    {r.decisionNote && <span className="block text-xs text-muted">Réponse : {r.decisionNote}</span>}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={r.removedDays.length ? "warning" : STATUS_TONE[r.status]}>
                      {REQUEST_STATUS_LABEL[r.status]}
                    </Badge>
                    {r.status === "en_attente" && (
                      <ActionForm
                        action={cancelMyRequestAction}
                        hidden={{ id: r.id }}
                        submit="Annuler"
                        quoi={describeRequest(r)}
                        confirm={{
                          title: "Retirer cette demande ?",
                          message: `${describeRequest(r)}. Votre responsable ne la verra plus en attente.`,
                          confirmLabel: "Retirer la demande",
                        }}
                        className="space-y-0"
                        buttonClass={myQuiet}
                      />
                    )}
                  </span>
                </li>
              ))}
            </FoldedList>
          ) : (
            <p className="text-sm text-muted">Aucune demande pour l&apos;instant.</p>
          )}
        </section>
      </div>
    </>
  );
}
