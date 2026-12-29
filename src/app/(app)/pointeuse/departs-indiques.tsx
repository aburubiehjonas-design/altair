import type { AccessContext } from "@/lib/auth/permissions";
import type { dayBoard } from "@/lib/services/team/clock-tableaux";
import { fitsMissingOut } from "@/lib/services/team/clock-commun";
import { toldOutsOfDay, type ToldKind } from "@/lib/services/team/tell-missing-out";
import { MISSING_OUT, missesBreakEnd } from "@/lib/team/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { manualEventAction } from "./actions";

const TEXT: Record<ToldKind, { title: string; body: string; reason: string; submit: string }> = {
  out: {
    title: "indique un départ",
    body: "Son départ n'est pas pointé.",
    reason: "Départ oublié, heure indiquée par le salarié",
    submit: "Ajouter ce départ",
  },
  break_end: {
    title: "indique une reprise après la pause",
    body: "Sa fin de pause n'est pas pointée.",
    reason: "Fin de pause oubliée, heure indiquée par le salarié",
    submit: "Ajouter cette reprise",
  },
};

/** Départ ou reprise oubliés dont le salarié a dit l'heure (tours 126 et 135) : ajoutés d'un toucher, sans rien retaper. */
export async function DepartsIndiques({
  ctx,
  establishmentId,
  day,
  rows,
}: {
  ctx: AccessContext;
  establishmentId: string;
  day: string;
  rows: Awaited<ReturnType<typeof dayBoard>>["rows"];
}) {
  const list = await Promise.all(
    (["out", "break_end"] as const).map(async (kind) => {
      const missing = rows.filter(
        (r) =>
          // Heures déjà validées à la main : ajouter le pointage ne changerait plus rien.
          !(r.shifts.length > 0 && r.shifts.every((s) => s.validated)) &&
          (kind === "out" ? r.issues.includes(MISSING_OUT) : r.sessions.some(missesBreakEnd)),
      );
      const told = await toldOutsOfDay(
        ctx,
        establishmentId,
        day,
        missing.map((r) => r.employee.id),
        kind,
      );
      return missing
        .filter((r) => {
          const time = told.get(r.employee.id);
          // Heure du midi déjà ajoutée : elle ne répond pas à un départ oublié le soir.
          return !!time && (kind === "break_end" || fitsMissingOut(day, time, r.sessions));
        })
        .map((r) => ({ kind, employee: r.employee, time: told.get(r.employee.id)! }));
    }),
  );
  return list.flat().map(({ kind, employee, time }) => {
    const t = TEXT[kind];
    return (
      <Alert
        key={kind + employee.id}
        tone="warning"
        title={`${employee.name} ${t.title} à ${time.replace(":", " h ")}`}
      >
        <div data-depart-indique={kind}>
          {t.body} Si l&apos;heure est juste, ajoutez-la.
          <ActionForm
            action={manualEventAction}
            hidden={{ establishmentId, day, employeeId: employee.id, kind, time, reason: t.reason }}
            submit={t.submit}
            buttonClass="mt-2 inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
          />
        </div>
      </Alert>
    );
  });
}
