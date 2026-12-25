/**
 * Forme compacte de l'état des shifts envoyé à la grille du planning pour « Annuler » / « Rétablir » (audit vitesse du
 * 21/12) : un tableau par shift au lieu d'un objet à 18 clés, sans l'établissement (le même pour toute la semaine).
 * La page pèse ~50 Ko de moins ; la grille retrouve exactement les mêmes objets avec `unpackShiftStates`.
 */
import type { ShiftState } from "@/lib/services/team/planning-retablir";

export type PackedShiftState = (string | number | null)[];

const KEYS = [
  "id",
  "employeeId",
  "team",
  "date",
  "startTime",
  "endTime",
  "breakMinutes",
  "tag",
  "note",
  "color",
  "meals",
  "noShow",
  "actualStart",
  "actualEnd",
  "actualBreakMinutes",
  "validatedAt",
  "validatedBy",
] as const;

export function packShiftStates(list: ShiftState[]): PackedShiftState[] {
  return list.map((s) => {
    const row: PackedShiftState = KEYS.map((k) => (k === "noShow" ? (s.noShow ? 1 : 0) : s[k]));
    while (row.length && row[row.length - 1] === null) row.pop();
    return row;
  });
}

export function unpackShiftStates(establishmentId: string, packed: PackedShiftState[]): ShiftState[] {
  return packed.map((row) => {
    const o: Record<string, unknown> = { establishmentId };
    KEYS.forEach((k, i) => {
      const v = row[i] ?? null;
      o[k] = k === "noShow" ? v === 1 : v;
    });
    return o as ShiftState;
  });
}
