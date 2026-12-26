/** Dossier HACCP : écritures communes à toutes les rubriques. */
import { type Block } from "@/lib/documents/pdf";
import { formatTemperature } from "@/lib/haccp/rules";

/** Plafond par rubrique : au-delà, le dossier est refusé (jamais tronqué en silence) et la période doit être découpée. */
export const DOSSIER_MAX_ROWS = 20_000;
export const t = (v: string | null | undefined) => (v ? formatTemperature(v) : "-");
export const cancelled = (c: { cancelledAt: Date | string | null; cancelReason: string | null }) =>
  c.cancelledAt ? ` [ANNULÉ : ${c.cancelReason ?? ""}]` : "";
export const ok = (b: boolean | null) => (b === null ? "-" : b ? "Conforme" : "NON CONFORME");
export const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** Du plus ancien au plus récent : les listes sont lues dans l'ordre inverse. */
export const asc = <T>(rows: T[]) => [...rows].reverse();

export function fr(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export const none = (label: string): Block => ({
  kind: "para",
  text: `Aucun enregistrement sur la période (${label}) : donnée manquante.`,
});
