/** Mon planning : ce qui attend le salarié en haut de l'écran. */
import Link from "next/link";
import { ChevronRight, ListChecks, PenLine } from "lucide-react";
import type { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import type { LongLeave } from "@/lib/team/long-leave";
import { absenceLabel } from "@/lib/team/planning";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";
import type { myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import type { myQuizStatus } from "@/lib/services/administratif/administratif-qcm";
import { fmtMark } from "@/lib/administratif/sales-steps";

const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");

/** Après minuit, le service d'hier soir encore en cours. */
export function ServiceEnCours({ night }: { night: Awaited<ReturnType<typeof myPlanningWeek>>["shifts"][number] }) {
  return (
    <div className="mb-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-2.5 text-sm" data-night-shift>
      <p className="font-semibold text-fg">Votre service en cours</p>
      <p className="text-xs text-muted">
        Depuis hier {night.startTime}, fin prévue à {night.endTime}
        {night.place ? ` (${night.loan ? "en prêt : " : ""}${night.place})` : ""}
      </p>
    </div>
  );
}

/** Invité avant son arrivée : la date de début, et le chemin vers cette semaine-là (tour 153). */
export function ArriveeProchaine({ day }: { day: string }) {
  return (
    <Link
      href={`/mon-planning?date=${day}`}
      className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-2.5 text-sm"
      data-arrivee
    >
      <span>
        <span className="block font-semibold text-fg">Vous commencez le {longDay(day)}</span>
        <span className="block text-xs text-muted">Voir cette semaine-là</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
    </Link>
  );
}

/** Arrêt, maternité… : jusqu'à quand, et le jour de reprise, même dans des semaines pas encore publiées (tour 188). */
export function LongueAbsence({ leave }: { leave: LongLeave }) {
  return (
    <div className="mb-3 rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm shadow-xs" data-longue-absence>
      <p className="font-semibold text-fg">
        {absenceLabel(leave.kind)} jusqu&apos;au {longDay(leave.to)}
      </p>
      <p className="text-xs text-muted">
        Reprise prévue le {longDay(leave.returnOn)}. Une autre date ? Prévenez votre responsable.
      </p>
    </div>
  );
}

/** Dernière semaine : l'accès se ferme le lendemain, ses fiches de paie avec (tour 186). */
export function DernierJour({ day, today }: { day: string; today: string }) {
  return (
    <Link
      href="/mon-planning/documents"
      className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-2.5 text-sm"
      data-dernier-jour
    >
      <span>
        <span className="block font-semibold text-fg">
          {day < today ? "Votre accès se ferme aujourd'hui" : `Votre dernier jour : ${longDay(day)}`}
        </span>
        <span className="block text-xs text-muted">Téléchargez vos fiches de paie et vos documents</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
    </Link>
  );
}

/**
 * Premières semaines : ce qui manque pour le contrat et le premier salaire n'était dit que dans l'onglet Moi, que rien ne
 * faisait ouvrir (tour 183). Disparaît une fois la fiche remplie, ou un mois après l'embauche.
 */
export function FicheACompleter({ count }: { count: number }) {
  return (
    <Link
      href="/mon-planning/moi"
      className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-2.5 text-sm"
      data-fiche-a-completer
    >
      <span>
        <span className="block font-semibold text-fg">Complétez votre fiche</span>
        <span className="block text-xs text-muted">
          {pluriel(count, "information manque", "informations manquent")} pour votre contrat et votre salaire
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
    </Link>
  );
}

/** Périodes envoyées à signer par le responsable (v0.272). */
export function PlanningsASigner({ toSign }: { toSign: Awaited<ReturnType<typeof myPendingSignatures>> }) {
  return (
    <Link
      href="/mon-planning/signer"
      className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-3 text-sm font-semibold text-fg"
      data-to-sign
    >
      <span>
        <PenLine aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />{" "}
        {toSign.length === 1 ? `Votre ${toSign[0]!.label} est à signer` : `${toSign.length} plannings à signer`}
      </span>
      <ChevronRight className="h-4 w-4 text-accent" aria-hidden />
    </Link>
  );
}

/** QCM des étapes de vente, ouvert pendant le service (v0.804). */
export function RappelQcm({ quiz }: { quiz: NonNullable<Awaited<ReturnType<typeof myQuizStatus>>> }) {
  return (
    <Link
      href={quiz.state === "note" ? "/mon-planning/documents" : "/mon-planning/qcm"}
      className={cn(
        "mb-3 flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-sm",
        quiz.state === "ouvert" || quiz.state === "note" ? "border-accent/40 bg-accent/5" : "border-border bg-surface",
      )}
      data-my-quiz={quiz.state}
    >
      <ListChecks aria-hidden className="h-5 w-5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-fg">
          {quiz.state === "fait"
            ? `QCM : ${fmtMark(quiz.mark)} / 20`
            : quiz.state === "note"
              ? "Note sur les QCM à signer"
              : `QCM à faire, ${quiz.size} questions`}
        </span>
        {quiz.state !== "ouvert" && (
          <span className="block text-xs text-muted">
            {quiz.state === "fait"
              ? "Voir la correction"
              : quiz.state === "note"
                ? "Dans Documents, avant le premier QCM"
                : "Il s'ouvre quand vous avez pointé"}
          </span>
        )}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
    </Link>
  );
}
