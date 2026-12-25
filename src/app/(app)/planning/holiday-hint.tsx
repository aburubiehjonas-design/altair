"use client";
import { holidaysInLeave, leaveHolidayWarning } from "@/lib/team/leave-holidays";

/** Unité des congés de l'établissement et département (fériés d'Alsace-Moselle) ; `null` si inconnus. */
export type LeaveRule = { unit: "ouvrables" | "ouvres"; department: string | null } | null;

/** Avant d'enregistrer : les jours fériés que ce congé va décompter (audit 360°, C02-011). */
export function HolidayHint({
  kind,
  part,
  from,
  until,
  rule,
}: {
  kind: string;
  part: string;
  from: string;
  until: string;
  rule: LeaveRule;
}) {
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  const text =
    ok.test(from) && ok.test(until)
      ? leaveHolidayWarning(
          holidaysInLeave(
            { kind, part, startDate: from, endDate: until },
            rule?.unit ?? "ouvrables",
            rule?.department ?? null,
          ),
        )
      : "";
  return (
    <div role="status">
      {text && (
        <p
          className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-meta text-fg first-letter:uppercase"
          data-holiday-hint
        >
          {text}
        </p>
      )}
    </div>
  );
}
