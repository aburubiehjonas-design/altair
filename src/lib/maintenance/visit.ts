import { dueAlready } from "@/lib/format/echeance-loin";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

/** Message après un passage noté : il dit aussi quand rien ne préviendra du prochain entretien (C06-188). */
export function visitMessage(
  rows: readonly { kind: string; nextDueOn: string | null }[],
  today = todayParis(),
): string {
  const silent = rows.filter((r) => r.kind !== "curative" && !r.nextDueOn).length;
  if (rows.length > 1)
    return `Passage noté pour ${rows.length} équipements.${silent ? ` Aucun prochain entretien prévu pour ${silent} d'entre eux : indiquez leur périodicité sur leur fiche.` : ""}${dueAlready(
      rows.map((r) => r.nextDueOn),
      today,
    )}`;
  const next = rows[0]?.nextDueOn;
  if (next && next < today) return `Intervention enregistrée.${dueAlready([next], today)}`;
  if (next) return `Intervention enregistrée. Prochain entretien le ${next.split("-").reverse().join("/")}.`;
  return silent
    ? "Intervention enregistrée. Aucun prochain entretien prévu : indiquez la périodicité sur la fiche."
    : "Intervention enregistrée.";
}

/** Facture d'une autre année (C06-360) : « 2016 » pour « 2026 » la sortait des coûts de l'année sans un mot. */
export function oldInvoice(on: string, today = todayParis()): string {
  if (on >= addDays(today, -366)) return "";
  return ` Attention, elle est datée du ${on.split("-").reverse().join("/")} et compte dans les coûts de ${on.slice(0, 4)} : vérifiez l'année.`;
}
