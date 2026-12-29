/** Dossier HACCP : écritures communes à toutes les rubriques. */
import { type Block } from "@/lib/documents/pdf";
import { formatTemperature } from "@/lib/haccp/rules";
import type { DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";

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

/** Lignes d'un registre préparées entre deux pauses. */
const LIGNES_PAR_MORCEAU = 50;
type Liste =
  "readings" | "receptionDetails" | "coolings" | "productTemps" | "oils" | "cleaning" | "checklists" | "traces";

/**
 * Un registre préparé par morceaux (C10-171) : une année très remplie se préparait d'un trait et les autres restaurants
 * attendaient. Mêmes lignes, même ordre qu'avec `registre(d)` : les listes se lisent de la fin vers le début (`asc`).
 */
export async function parMorceaux(
  d: DossierRows,
  liste: Liste,
  registre: (d: DossierRows) => Block[],
  souffler: () => Promise<void>,
): Promise<Block[]> {
  const lignes = d[liste] as unknown[];
  const morceau = (fin: number) =>
    registre({ ...d, [liste]: lignes.slice(Math.max(0, fin - LIGNES_PAR_MORCEAU), fin) });
  const blocs = morceau(lignes.length);
  const tableau = blocs.find((b) => b.kind === "table");
  for (let fin = lignes.length - LIGNES_PAR_MORCEAU; tableau && fin > 0; fin -= LIGNES_PAR_MORCEAU) {
    await souffler();
    for (const b of morceau(fin)) if (b.kind === "table") tableau.rows.push(...b.rows);
  }
  await souffler();
  return blocs;
}
