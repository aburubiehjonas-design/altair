/** Pointeuse : choix du jour et chiffres de la journée. */
import Link from "next/link";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { Card } from "@/components/ui/primitives";

const shiftDay = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/** Veille, aujourd'hui, lendemain, et ouverture de la borne. */
export function ChoixDuJour({
  establishmentId,
  day,
  today,
  href,
  canKiosk,
}: {
  establishmentId: string;
  day: string;
  today: string;
  /** Adresse de la page pour un jour. */ href: (day: string) => string;
  canKiosk: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Link
        href={href(shiftDay(day, -1))}
        className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      >
        ← Veille
      </Link>
      {day !== today && (
        <Link
          href={href(today)}
          className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          Aujourd&apos;hui
        </Link>
      )}
      {day < today && (
        <Link
          href={href(shiftDay(day, 1))}
          className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          Lendemain →
        </Link>
      )}
      {canKiosk && (
        <Link
          href={`/pointeuse/borne?e=${establishmentId}`}
          className="ml-auto inline-flex h-10 shrink-0 items-center rounded-btn bg-accent px-3 font-semibold text-white shadow-accent hover:bg-accent-strong"
        >
          Ouvrir la borne
        </Link>
      )}
    </div>
  );
}

/** Présents, en pause, à regarder. Un jour passé et terminé : qui a pointé, et les départs oubliés (tour 28). */
export function Chiffres({
  b,
  past,
}: {
  b: Pick<Awaited<ReturnType<typeof dayBoard>>, "present" | "onBreak" | "withIssues" | "clocked" | "forgotOut">;
  past: boolean;
}) {
  // La veille, un service de nuit peut encore être en cours : ses présents comptent.
  const over = past && !b.present && !b.onBreak;
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-4">
      {[
        ...(over
          ? [["Ont pointé", b.clocked, false] as const, ["Départs oubliés", b.forgotOut, b.forgotOut > 0] as const]
          : [["Présents", b.present, false] as const, ["En pause", b.onBreak, false] as const]),
        ["À regarder", b.withIssues, b.withIssues > 0] as const,
      ].map(([l, v, warn]) => (
        <Card key={String(l)} className="p-3 sm:p-6">
          <p className="truncate text-xs font-medium text-muted sm:text-meta">{l}</p>
          <p
            className={`num mt-1 text-h3 font-bold leading-none tracking-[-0.035em] sm:mt-2 sm:text-h1 ${warn ? "text-warning" : "text-fg"}`}
          >
            {v}
          </p>
        </Card>
      ))}
    </div>
  );
}
