"use client";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/primitives";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { pluriel } from "@/lib/format/pluriel";
import { mondayOf, shortDate } from "@/lib/team/planning";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { freeAbsentShiftsAction, type ActionState } from "./actions";
import { toast } from "./grille/gestes";

const redonner = (p: ActionState, f: FormData) =>
  freeAbsentShiftsAction(p, f).then((r) => {
    if (r.status === "success") toast({ ok: true, message: r.message ?? "", ids: [] });
    return r;
  });

/** Shifts restés au nom d'une personne absente, cette semaine et les suivantes : un geste les rend à pourvoir (tour 239). */
export function FreeAbsentShifts({
  est,
  from,
  name,
  x,
}: {
  est: string;
  from: string;
  name: string;
  x: { employeeId: string; count: number; first: string; last: string };
}) {
  // La ligne disparaît avec les shifts : la réponse se lit dans le message du bas.
  const [state, action, pending] = useActionState(sansCoupure(redonner), {
    status: "idle",
    message: null,
    fieldErrors: {},
  } as ActionState);
  const quand = x.count === 1 ? `le ${shortDate(x.first)}` : `du ${shortDate(x.first)} au ${shortDate(x.last)}`;
  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-meta print:hidden"
      data-shifts-absent={x.employeeId}
    >
      <p className="min-w-0 flex-[1_1_16rem]">
        <b className="font-semibold">{name}</b> {`garde ${pluriel(x.count, "shift")} pendant son absence, ${quand}.`}
      </p>
      {mondayOf(x.first) !== from && (
        <Link
          href={`/planning?e=${est}&semaine=${mondayOf(x.first)}`}
          className="inline-flex min-h-11 items-center font-semibold underline"
        >
          Voir
        </Link>
      )}
      <form
        action={action}
        onSubmit={(e) =>
          confirmSubmit(e, {
            message: `Rendre ${pluriel(x.count, "shift")} de ${name} à pourvoir ? Les heures, l'équipe et la note restent, l'absence aussi. Vous choisirez ensuite qui les prend.`,
            confirmLabel: "Rendre à pourvoir",
          })
        }
      >
        <input type="hidden" name="establishmentId" value={est} />
        <input type="hidden" name="employeeId" value={x.employeeId} />
        <input type="hidden" name="from" value={from} />
        <Button type="submit" size="sm" variant="secondary" disabled={pending} className="min-h-11">
          Rendre à pourvoir
        </Button>
      </form>
      {state.status === "error" && (
        <p role="alert" className="w-full text-danger">
          {state.message}
        </p>
      )}
    </div>
  );
}
