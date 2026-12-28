/**
 * Frise du jour du planning : bornes affichées et limites des gestes, en minutes depuis minuit (1 440 = minuit suivant).
 * Un shift appartient au jour où il commence : au-delà de minuit, il se pose sur le lendemain (C11-188).
 */
export const MINUIT = 24 * 60;
const PAS = 15;

/** 6 h à 2 h du matin, élargi si un shift commence plus tôt ou finit plus tard : sa barre était réduite à un trait. */
export function bornesFrise(shifts: readonly { start: number; end: number }[]): { from: number; to: number } {
  const from = Math.min(6 * 60, ...shifts.map((s) => Math.floor(s.start / 120) * 120));
  const to = Math.max(26 * 60, ...shifts.map((s) => Math.ceil(s.end / 120) * 120));
  return { from, to };
}

/** Décalage permis : le début reste dans la journée, la durée entre 15 minutes et moins de 24 heures. */
export function decalagePermis(
  mode: "move" | "start" | "end",
  minutes: number,
  { start, end }: { start: number; end: number },
): { s: number; e: number } {
  const entre = (min: number, max: number) => Math.min(Math.max(minutes, min), max);
  const dernier = MINUIT - PAS;
  if (mode === "move") {
    const d = entre(-start, dernier - start);
    return { s: d, e: d };
  }
  if (mode === "start")
    return { s: entre(Math.max(-start, end - start - dernier), Math.min(end - PAS, dernier) - start), e: 0 };
  return { s: 0, e: entre(start + PAS - end, start + dernier - end) };
}
