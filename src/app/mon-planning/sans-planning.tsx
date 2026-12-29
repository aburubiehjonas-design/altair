/** Mon planning, semaine sans rien à montrer : pas publiée, ou publiée avant l'arrivée du salarié (tour 212). */
import Link from "next/link";
import { Alert, EmptyState } from "@/components/ui/primitives";
import type { AccessContext } from "@/lib/auth/permissions";
import { logged } from "@/lib/fallback";
import { phoneClockOpen } from "@/lib/services/team/clock-telephone";
import type { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { isNewcomer } from "@/lib/services/team/my-employee";
import { isActiveOn } from "@/lib/team/hr";
import { mondayOf } from "@/lib/team/planning";

/** Le jour du premier service, l'écran ne disait pas quoi faire : ses heures comptent même sans planning, encore faut-il pointer. */
export async function SansPlanning({
  ctx,
  monday,
  today,
  atWork,
}: {
  ctx: AccessContext;
  monday: string;
  today: string;
  /** Sous contrat aujourd'hui. */ atWork: boolean;
}) {
  if (monday < mondayOf(today))
    return (
      <EmptyState title="Pas de planning publié">
        Aucun planning n&apos;a été publié pour cette semaine passée.
      </EmptyState>
    );
  const now = atWork && monday === mondayOf(today);
  const phone = now && (await phoneClockOpen(ctx).catch(logged("mon-planning", false)));
  return (
    <EmptyState
      title="Planning pas encore publié"
      action={
        phone && (
          <Link
            href="/mon-planning/pointer"
            className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-accent"
          >
            Ouvrir Pointer
          </Link>
        )
      }
    >
      Votre responsable n&apos;a pas encore publié le planning de cette semaine.
      {now && (
        <span className="mt-2 block text-fg" data-travail-aujourdhui>
          Vous travaillez aujourd&apos;hui ? Demandez vos horaires à votre responsable
          {phone ? ", et pointez comme d'habitude : vos heures comptent même sans planning." : "."}
        </span>
      )}
    </EmptyState>
  );
}

/** Embauché après la publication : « Pas de shift » sept fois ressemblait à une semaine de repos. */
export function PremiereSemaineVide({
  w,
  contracts,
  today,
}: {
  w: Awaited<ReturnType<typeof myPlanningWeek>>;
  contracts: readonly { startDate: string; endDate: string | null }[];
  today: string;
}) {
  const shown =
    !w.shifts.length &&
    !w.absences.length &&
    w.monday >= mondayOf(today) &&
    contracts.some((c) => isActiveOn(c, today)) &&
    isNewcomer(contracts, today);
  if (!shown) return null;
  return (
    <div className="mb-4" data-premiere-semaine-vide>
      <Alert tone="info" title="Aucun shift pour vous cette semaine">
        Le planning a peut-être été publié avant votre arrivée. Demandez vos horaires à votre responsable.
      </Alert>
    </div>
  );
}
