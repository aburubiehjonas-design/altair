import Link from "next/link";
import type { AccessContext } from "@/lib/auth/permissions";
import { frDate } from "@/lib/home/dates";
import { pluriel } from "@/lib/format/pluriel";
import { pendingPunchDays } from "@/lib/services/team/clock-validation";
import { Alert } from "@/components/ui/primitives";

const SHOWN = 8;

/**
 * Journées, autres que celle affichée, où des pointages hors ligne attendent (AP-109) : « Pointages à valider » de l'accueil RH
 * ou de la Fin de mois ouvrait la page d'aujourd'hui, vide, sans dire quel jour regarder.
 */
export async function PendingDays({
  ctx,
  establishmentId,
  day,
  href,
}: {
  ctx: AccessContext;
  establishmentId: string;
  day: string;
  href: (day: string) => string;
}) {
  const days = (await pendingPunchDays(ctx, establishmentId)).filter((d) => d.day !== day);
  if (!days.length) return null;
  const total = days.reduce((t, d) => t + d.count, 0);
  return (
    <Alert
      tone="warning"
      title={`${pluriel(total, "pointage")} hors ligne à valider ${days.length > 1 ? "sur d'autres jours" : "un autre jour"}`}
    >
      <ul className="mt-1 flex flex-wrap gap-2" data-pending-days>
        {days.slice(0, SHOWN).map((d) => (
          <li key={d.day}>
            <Link
              href={href(d.day)}
              className="inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
            >
              {frDate(d.day, "long")} ({d.count})
            </Link>
          </li>
        ))}
      </ul>
      {days.length > SHOWN && (
        <p className="mt-1">Et {pluriel(days.length - SHOWN, "autre jour", "autres jours")} ensuite.</p>
      )}
    </Alert>
  );
}
