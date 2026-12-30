"use client";
import { useEffect, useRef, useState } from "react";
import {
  holidaysInLeave,
  leaveDaysText,
  leaveHalfDays,
  leaveRequestAdvice,
  soldeAuDepart,
} from "@/lib/team/leave-holidays";
import { plannedText, shiftsDuring, type PlannedShift } from "@/lib/team/absence-overlap";
import { pluriel } from "@/lib/format/pluriel";

type Leave = { kind: string; part: string; startDate: string; endDate: string };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Avant d'envoyer : combien de jours de congés la demande décompte, fériés compris (audit 360°, C02-012). */
export function LeaveCount({
  unit,
  department,
  left,
  forecast = [],
  planned,
}: {
  /** Null : pas de congés payés à compter (stagiaire, dirigeant), le reste s'affiche quand même. */
  unit: "ouvrables" | "ouvres" | null;
  department: string | null;
  left: { half: number; text: string; waiting?: number } | null;
  /** Solde prévu au début des mois à venir : une demande pour l'été ne se compare pas au solde de janvier. */
  forecast?: readonly { month: string; half: number; text: string; quand: string }[];
  /** Ses services publiés à venir. */
  planned: readonly PlannedShift[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [v, setV] = useState<Leave | null>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => {
      const f = new FormData(form);
      const get = (k: string) => String(f.get(k) ?? "");
      setV({
        kind: get("kind"),
        part: get("part"),
        startDate: get("startDate"),
        endDate: get("endDate") || get("startDate"),
      });
    };
    // Après un envoi réussi, le formulaire se vide : la lecture attend que les champs le soient.
    const later = () => setTimeout(read, 0);
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    form.addEventListener("reset", later);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
      form.removeEventListener("reset", later);
    };
  }, []);
  const dated = v && ISO.test(v.startDate) && ISO.test(v.endDate) && v.endDate >= v.startDate;
  const ready = dated && unit && v.kind === "conge_paye";
  const half = v && v.part !== "journee" && v.endDate !== v.startDate;
  const solde = ready ? soldeAuDepart(v.startDate, left, forecast) : null;
  const advice = ready && !half ? leaveRequestAdvice(v, unit, solde) : null;
  /** Pas assez aujourd'hui, assez le moment venu : rassure au lieu d'avertir. */
  const later = ready && !half && !advice && left && solde?.quand && leaveHalfDays(v, unit) > left.half ? solde : null;
  const busy = dated && !half ? shiftsDuring(v, planned) : [];
  const holidays = ready ? holidaysInLeave(v, unit, department) : [];
  return (
    <div ref={ref} role="status" className="space-y-3">
      {ready && (
        <div className="rounded-xl bg-accent-soft px-3 py-2 text-sm text-fg" data-leave-count>
          {half ? (
            <p>
              Une demi-journée, c&apos;est un seul jour : mettez la même date deux fois, ou choisissez « Toute la
              journée ».
            </p>
          ) : (
            <p>
              <strong>{leaveDaysText(leaveHalfDays(v, unit))}</strong>
              {unit === "ouvrables" ? ", samedi compris, sans le dimanche." : ", sans le samedi ni le dimanche."}
            </p>
          )}
          {advice && (
            <p className="mt-1 font-medium text-warning" data-leave-advice>
              {advice}
            </p>
          )}
          {later && (
            <p className="mt-1" data-leave-later>
              Vous avez {left!.text} aujourd&apos;hui, et environ {later.text} {later.quand} si rien ne change.
            </p>
          )}
          {holidays.length > 0 && (
            <p className="mt-1 text-xs text-muted">
              Dont {pluriel(holidays.length, "jour férié", "jours fériés")} ({holidays.map((h) => h.label).join(", ")})
              : non {holidays.length > 1 ? "décomptés" : "décompté"} si le restaurant est fermé.
            </p>
          )}
        </div>
      )}
      {busy.length > 0 && (
        <p className="rounded-xl bg-warning/10 px-3 py-2 text-sm text-fg" data-leave-shifts>
          Vous avez {busy.length > 1 ? "des services prévus" : "un service prévu"} : {plannedText(busy)}. Tant que votre
          responsable n&apos;a pas accepté, votre planning ne change pas.
        </p>
      )}
    </div>
  );
}
