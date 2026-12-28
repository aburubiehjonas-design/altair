import type { AccessContext } from "@/lib/auth/permissions";
import type { dayBoard } from "@/lib/services/team/clock-tableaux";
import { toldOutsOfDay } from "@/lib/services/team/tell-missing-out";
import { MISSING_OUT } from "@/lib/team/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { manualEventAction } from "./actions";

/** Départ oublié dont le salarié a dit l'heure (appli Planning, tour 126) : ajouté d'un toucher, sans rien retaper. */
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
  const missing = rows.filter((r) => r.issues.includes(MISSING_OUT));
  const told = await toldOutsOfDay(
    ctx,
    establishmentId,
    day,
    missing.map((r) => r.employee.id),
  );
  return missing
    .filter((r) => told.has(r.employee.id))
    .map((r) => {
      const time = told.get(r.employee.id)!;
      return (
        <Alert
          key={r.employee.id}
          tone="warning"
          title={`${r.employee.name} indique un départ à ${time.replace(":", " h ")}`}
        >
          <div data-depart-indique>
            Son départ n&apos;est pas pointé. Si l&apos;heure est juste, ajoutez-la.
            <ActionForm
              action={manualEventAction}
              hidden={{
                establishmentId,
                day,
                employeeId: r.employee.id,
                kind: "out",
                time,
                reason: "Départ oublié, heure indiquée par le salarié",
              }}
              submit="Ajouter ce départ"
              buttonClass="mt-2 inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
            />
          </div>
        </Alert>
      );
    });
}
