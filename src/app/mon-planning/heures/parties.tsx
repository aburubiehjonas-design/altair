/** Parties de la page Mes heures (découpée au tour 127 de l'audit 360°, chantier 12). */
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { monthLabel, type myCounters, shiftMonth } from "@/lib/services/team/my-counters";
import { asBankDays, hourBankYearEndAlert, hourBankYearStart } from "@/lib/services/team/hour-bank";
import { addDays, fmtHours, shortDate } from "@/lib/team/planning";
import { LEAVE_UNITS, fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { deMois } from "@/lib/home/dates";
import { cn } from "@/components/ui/cn";
import { Glisser } from "@/components/team/my-space/glisser";
import { STUDENT_WARN_HOURS, STUDENT_YEAR_HOURS } from "@/lib/team/student-hours";
import { spokenLength } from "@/lib/team/dit-a-voix-haute";
import { signedHours } from "./format";

const card = "rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs";
const navBtn =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const diffTone = (m: number) => (m > 0 ? "text-accent" : m < 0 ? "text-danger" : "text-muted");

type Compteurs = NonNullable<Awaited<ReturnType<typeof myCounters>>>;
type Mois = NonNullable<Compteurs["month"]>;

/** Mois affiché, avec le précédent et le suivant. */
export function ChoixDuMois({ month, label, current }: { month: string; label: string; current: boolean }) {
  return (
    <div className="@container mb-4">
      <Glisser before="Mois précédent" after="Mois suivant" />
      <div className="flex items-center gap-2 @max-[15rem]:flex-wrap @max-[15rem]:justify-between">
        <Link
          href={`/mon-planning/heures?mois=${shiftMonth(month, -1)}`}
          className={navBtn}
          aria-label="Mois précédent"
        >
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0 flex-1 text-center @max-[15rem]:-order-1 @max-[15rem]:basis-full">
          <p className="text-sm font-semibold capitalize text-fg">{label}</p>
          {current ? (
            <p className="text-xs text-muted">En direct</p>
          ) : (
            <Link
              href="/mon-planning/heures"
              className="-my-3 inline-flex min-h-11 items-center px-3 text-xs font-medium text-accent"
            >
              Voir le mois en cours
            </Link>
          )}
        </div>
        <Link href={`/mon-planning/heures?mois=${shiftMonth(month, 1)}`} className={navBtn} aria-label="Mois suivant">
          <ChevronRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

/** Heures validées, pointées et prévues du mois, face au contrat. */
export function MonMois({ m, today, current, past }: { m: Mois; today: string; current: boolean; past: boolean }) {
  return (
    <section className={card} data-my-month>
      {/* Audit RH R-15 : rien de publié ce mois → on montre ce qui est prévu au contrat plutôt qu'un « 0 h » qui inquiète. */}
      {m.total === 0 && m.unpublished > 0 && m.contractMonth !== null ? (
        <div data-my-month-pending>
          <p className="text-xs font-medium text-muted">
            {current ? "Prévu au contrat ce mois-ci" : "Prévu au contrat pour ce mois"}
          </p>
          <p className="num mt-1 text-h1 font-bold leading-none tracking-[-0.03em] text-fg">
            {fmtHours(m.contractMonth)}
          </p>
          <p className="mt-1 text-xs text-muted">
            {past
              ? "Aucune heure prévue, pointée ni validée ce mois-là."
              : "Vos heures s'affichent ici dès que votre responsable publie le planning de la semaine."}
          </p>
        </div>
      ) : (
        <>
          <p className="text-xs font-medium text-muted">Heures du mois</p>
          <p className="num mt-1 text-h1 font-bold leading-none tracking-[-0.03em] text-fg">{fmtHours(m.total)}</p>
        </>
      )}
      <dl className="mt-3 divide-y divide-border text-sm">
        <div className="flex justify-between py-1.5">
          <dt>Validées</dt>
          <dd className="num whitespace-nowrap font-semibold">{fmtHours(m.validated)}</dd>
        </div>
        <div className="flex justify-between py-1.5">
          <dt>Prévues</dt>
          <dd className="num whitespace-nowrap font-semibold">{fmtHours(m.planned)}</dd>
        </div>
        {m.clocked > 0 && (
          <div className="flex justify-between py-1.5" data-my-clocked>
            <dt>Pointées, à valider</dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(m.clocked)}</dd>
          </div>
        )}
        <div className="flex justify-between py-1.5">
          <dt>Jours travaillés</dt>
          <dd className="num whitespace-nowrap font-semibold">{m.workedDays}</dd>
        </div>
        {m.night > 0 && (
          <div className="flex justify-between gap-3 py-1.5" data-my-night>
            <dt>
              Dont heures de nuit <span className="whitespace-nowrap text-xs text-muted">(22 h à 7 h)</span>
            </dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(m.night)}</dd>
          </div>
        )}
        {m.holidays.map((h, i) => (
          <div key={i} className="flex justify-between gap-3 py-1.5" data-my-holiday>
            <dt>
              Dont férié : {h.label}{" "}
              <span className="whitespace-nowrap text-xs text-muted">
                {shortDate(h.date)}
                {h.eve && ", après minuit"}
                {h.date.slice(5) === "05-01" && ", payé double"}
                {h.day < m.pay.from && `, paie ${deMois(moisSeul(shiftMonth(m.month, -1)))}`}
              </span>
            </dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(h.minutes)}</dd>
          </div>
        ))}
        {m.contractMonth !== null && (
          <div className="flex justify-between gap-3 py-1.5">
            <dt>
              Contrat ({m.weeklyHours.map((h) => `${String(Number(h)).replace(".", ",")} h`).join(", puis ")}/sem.
              {m.weeklyHoursSince && ` depuis le ${shortDate(m.weeklyHoursSince)}`})
            </dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(m.contractMonth)}</dd>
          </div>
        )}
        {m.absences.map((a) => (
          <div key={a.kind} className="flex justify-between py-1.5">
            <dt>{a.label}</dt>
            <dd className="num whitespace-nowrap font-semibold">
              {String(a.days).replace(".", ",")} j
              {a.counted !== null && (
                <span className="font-normal text-muted" data-conges-decomptes>
                  {" "}
                  dont {a.counted.replace(".", ",")} {Number(a.counted) >= 2 ? "décomptés" : "décompté"}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {m.contractPartial && (
        <p className="mt-2 text-xs text-muted" data-contrat-partiel>
          Heures du contrat comptées pour vos jours sous contrat seulement.
        </p>
      )}
      {m.unpublished > 0 && (
        <p className="mt-2 text-xs text-muted">
          {m.unpublished === 1
            ? `1 semaine ${past ? "non" : "pas encore"} publiée : seules les heures déjà pointées ou validées y sont comptées.`
            : `${m.unpublished} semaines ${past ? "non" : "pas encore"} publiées : seules les heures déjà pointées ou validées y sont comptées.`}
        </p>
      )}
      {m.weeks.length > 0 && <SemaineParSemaine weeks={m.weeks} today={today} />}
      <AuDelaDuContrat m={m} />
      <PaieDuMois m={m} />
    </section>
  );
}

const moisSeul = (ym: string) => monthLabel(ym).split(" ")[0]!;

/** Ce que le comptable reçoit pour ce mois : semaines entières, avec leurs nuits, leurs repas et leurs fériés (tour 174). */
function PaieDuMois({ m }: { m: Mois }) {
  const { pay } = m;
  if (!pay.minutes || (pay.minutes === m.total && !pay.meals)) return null;
  const nuit = pay.night > 0 && pay.night !== m.night;
  return (
    <p className="mt-2 text-xs text-muted" data-my-pay-weeks>
      La paie compte des semaines entières : pour {moisSeul(m.month)}, du {shortDate(pay.from)} au {shortDate(pay.to)},
      soit <strong className="num font-semibold text-fg">{fmtHours(pay.minutes)}</strong>
      {nuit && `, dont ${fmtHours(pay.night)} de nuit`}
      {pay.meals > 0 && `, et ${pluriel(pay.meals, "repas", "repas")} sur place`}.
      {pay.holidays.map(
        (h) =>
          ` ${h.label} (${shortDate(h.date)}${h.eve ? ", après minuit" : ""}) : ${fmtHours(h.minutes)}, dans cette paie.`,
      )}
    </p>
  );
}

/**
 * Heures complémentaires (temps partiel) et supplémentaires des semaines finies : ce que le salarié cherche sur son bulletin. Avec
 * deux restaurants, chacun n'en exporte que sa part (tour 166).
 */
function AuDelaDuContrat({ m }: { m: Mois }) {
  const b = m.beyond;
  if (!b || (!b.complementary && !b.overtime)) return null;
  return (
    <div className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-sm text-fg" data-my-beyond>
      <p className="font-semibold">Au-delà de votre contrat, semaines de paie finies</p>
      <dl className="mt-1 space-y-1">
        {b.complementary > 0 && (
          <div className="flex justify-between gap-3">
            <dt>Heures complémentaires</dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(b.complementary)}</dd>
          </div>
        )}
        {b.overtime > 0 && (
          <div className="flex justify-between gap-3">
            <dt>Heures supplémentaires{b.asRest && " (rendues en repos)"}</dt>
            <dd className="num whitespace-nowrap font-semibold">{fmtHours(b.overtime)}</dd>
          </div>
        )}
      </dl>
      {b.unconfirmed && (
        <p className="mt-1 text-xs text-muted" data-my-beyond-unconfirmed>
          À confirmer : une partie des heures de ces semaines n&apos;est encore ni pointée ni validée.
        </p>
      )}
    </div>
  );
}

function SemaineParSemaine({ weeks, today }: { weeks: Mois["weeks"]; today: string }) {
  return (
    <>
      <h2 className="mb-1 mt-4 text-sm font-bold text-fg">Semaine par semaine</h2>
      <ul className="divide-y divide-border text-sm" data-my-weeks>
        {weeks.map((w) => (
          <li key={w.monday}>
            <Link
              href={`/mon-planning?date=${w.monday}`}
              className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-2 hover:text-accent"
            >
              <span>
                {w.label}{" "}
                <span className="text-xs text-muted">
                  du {shortDate(w.monday)} au {shortDate(addDays(w.monday, 6))}
                </span>
              </span>
              {w.published || w.minutes > 0 ? (
                <span className="num font-semibold">
                  {fmtHours(w.minutes)}
                  {w.published && w.contract !== null && (
                    <span className={cn("ml-2 text-xs", diffTone(w.minutes - w.contract))}>
                      <span className="sr-only">, écart au contrat : {spokenLength(w.minutes - w.contract)}</span>
                      <span aria-hidden>{signedHours(w.minutes - w.contract)}</span>
                    </span>
                  )}
                  {!w.published && <span className="ml-2 text-xs font-normal text-muted">pointées</span>}
                </span>
              ) : (
                <span className="text-xs text-muted">
                  {addDays(w.monday, 6) < today ? "Non publiée" : "Pas encore publiée"}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {weeks.some((w) => w.contract !== null) && (
        <p className="mt-2 text-xs text-muted">Semaine entière, comparée au contrat, congés et arrêts déduits.</p>
      )}
    </>
  );
}

/** Compteur de la bande d'heures : solde, puis les dernières semaines. */
/** Tour 211 : étudiant étranger, ses heures de l'année du titre face aux 964 h permises sans autorisation de travail. */
export function MonAnneeEtudiante({ since, minutes }: { since: string; minutes: number }) {
  const left = STUDENT_YEAR_HOURS * 60 - minutes;
  return (
    <section className={card} data-my-student-year>
      <p className="text-xs font-medium text-muted">Titre étudiant, depuis le {since.split("-").reverse().join("/")}</p>
      <p className="num mt-1 text-lead font-bold text-fg">
        {fmtHours(minutes)} faites ici sur {STUDENT_YEAR_HOURS}h par an
      </p>
      <p
        className={cn("mt-1 text-xs", left < (STUDENT_YEAR_HOURS - STUDENT_WARN_HOURS) * 60 ? "text-fg" : "text-muted")}
      >
        {left >= 0
          ? `Il reste ${fmtHours(left)}, moins vos heures chez un autre employeur.`
          : "La limite est dépassée : parlez-en à votre responsable avant votre prochain service."}
      </p>
    </section>
  );
}

export function MaBande({
  bank,
  today,
  ends = null,
}: {
  bank: NonNullable<Compteurs["bank"]>;
  today: string;
  /** Dernier jour du contrat, sans autre ensuite. */
  ends?: string | null;
}) {
  const horsSemaines = [
    bank.opening !== 0 && `${signedHours(bank.opening)} reporté de ${bank.year - 1}`,
    bank.corrections !== 0 && `${signedHours(bank.corrections)} de corrections`,
  ].filter(Boolean);
  const nextStart = hourBankYearStart(bank.year + 1);
  const frDate = (d: string) => d.split("-").reverse().join("/");
  return (
    <section className={cn(card, "@container")} data-my-bank>
      <p className="text-xs font-medium text-muted">Bande d&apos;heures au {shortDate(bank.until)}</p>
      <p
        className={cn(
          "num mt-1 text-h1 font-bold leading-none tracking-[-0.03em]",
          bank.balance < 0 ? "text-danger" : "text-fg",
        )}
      >
        {signedHours(bank.balance)}
      </p>
      {bank.balance !== 0 &&
        (() => {
          const d = asBankDays(bank.balance);
          return (
            <p className="mt-1 text-xs text-muted">
              Soit{" "}
              {d.days
                ? `${d.days} jour${d.days > 1 ? "s" : ""} de 8 h${d.minutes ? ` et ${fmtHours(d.minutes)}` : ""}`
                : fmtHours(d.minutes)}{" "}
              {bank.balance > 0 ? "à récupérer" : "à rattraper"}.
            </p>
          );
        })()}
      {bank.blank > 0 && (
        <p className="mt-2 text-xs text-fg" data-bank-blank>
          {bank.blank === 1
            ? "1 semaine sans planning publié ni pointage y compte pour 0 h."
            : `${bank.blank} semaines sans planning publié ni pointage y comptent pour 0 h.`}{" "}
          Vous avez travaillé ? Dites-le à votre responsable.
        </p>
      )}
      {ends && bank.balance !== 0 && ends <= addDays(today, 60) && (
        <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-sm text-fg" data-bande-fin-contrat>
          Votre contrat {ends < today ? "s'est terminé" : "se termine"} le {frDate(ends)}. Demandez à votre responsable
          comment ces heures seront réglées.
        </p>
      )}
      {bank.daysToPost > 0 && hourBankYearEndAlert(today) && !(ends && ends < nextStart) && (
        <div className="mt-3">
          <Alert
            tone="warning"
            title={`Ces heures sont à prendre avant le ${shortDate(nextStart)} : voyez avec votre responsable`}
          />
        </div>
      )}
      {/* Très grand texte sur petit téléphone : « Fait » et « Contrat » s'effacent, « Semaine par semaine » les donne déjà. */}
      {bank.weeks.length > 0 && (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">Semaine</th>
              <th className="py-1 text-right font-medium @max-[15rem]:hidden">Fait</th>
              <th className="py-1 text-right font-medium @max-[15rem]:hidden">Contrat</th>
              <th className="py-1 text-right font-medium">Écart</th>
              <th className="py-1 text-right font-medium">Solde</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {bank.weeks.map((w) => (
              <tr key={w.monday}>
                <td className="py-1.5">{w.label}</td>
                <td className="num py-1.5 text-right @max-[15rem]:hidden">{fmtHours(w.done)}</td>
                <td className="num py-1.5 text-right text-muted @max-[15rem]:hidden">{fmtHours(w.base)}</td>
                <td className={cn("num py-1.5 text-right", diffTone(w.diff))}>{signedHours(w.diff)}</td>
                <td className="num py-1.5 text-right font-semibold">{signedHours(w.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {horsSemaines.length > 0 && (
        <p className="mt-2 text-xs text-muted">S&apos;ajoute aux écarts des semaines : {horsSemaines.join(" et ")}.</p>
      )}
      <p className="mt-2 text-xs text-muted">
        {bank.reportedOut
          ? `Nouveau compteur le ${frDate(nextStart)} : il repart de ${signedHours(bank.reportedOut)} (reporté sur ${bank.year + 1}).`
          : `Nouveau compteur, à 0, le ${frDate(nextStart)} (premier lundi de l'année).`}
      </p>
      {bank.previous && (
        <p className="mt-2 text-sm text-fg" data-bank-previous>
          Fin {bank.year - 1} : {signedHours(bank.previous.balance)}
          {bank.previous.reported
            ? `, dont ${signedHours(bank.previous.reported)} reporté sur ${bank.year}.`
            : `, pas reporté sur ${bank.year}. Une question ? Voyez avec votre responsable.`}
        </p>
      )}
    </section>
  );
}

/** Congés payés et repos compensateur. */
export function MesConges({ leave }: { leave: NonNullable<Compteurs["leave"]> }) {
  return (
    <section className={card} data-my-leave-counters>
      {leave.cp.eligible && (
        <>
          <p className="text-xs font-medium text-muted">Congés payés disponibles</p>
          <p
            className={cn(
              "num mt-1 text-h1 font-bold leading-none tracking-[-0.03em]",
              isNegative(leave.cp.total) ? "text-danger" : "text-fg",
            )}
          >
            {fmtDays(leave.cp.total)}
          </p>
          <dl className="mt-3 divide-y divide-border text-sm">
            <div className="flex justify-between py-1.5">
              <dt>Reste de l&apos;an dernier (N-1)</dt>
              <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.balancePrev)}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt>Reste de cette année (N)</dt>
              <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.balanceCur)}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt>Après les congés déjà posés</dt>
              <dd className="num whitespace-nowrap font-semibold">{fmtDays(leave.cp.projected)}</dd>
            </div>
          </dl>
        </>
      )}
      {leave.rc.shown && (
        <p className="mt-2 flex justify-between text-sm">
          <span>Repos compensateur</span>
          <strong className={leave.rc.balanceMin < 0 ? "text-danger" : ""}>{fmtRestHours(leave.rc.balanceMin)}</strong>
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        En {LEAVE_UNITS.find((u) => u.code === leave.settings.cpUnit)?.label.toLowerCase()}.
      </p>
      <Link
        href="/mon-planning/absences"
        className="-mb-2 inline-flex min-h-11 items-center text-sm font-medium text-accent"
      >
        Demander une absence
      </Link>
    </section>
  );
}
