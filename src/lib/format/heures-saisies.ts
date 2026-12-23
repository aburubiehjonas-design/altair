import { typedNumber } from "./nombre-saisi";

/**
 * Durée tapée à la main, en heures décimales : « 35h30 » ou « 35 h 30 » donne « 35.5 », « 39 h » donne « 39 », « 24,5 » donne
 * « 24.5 ». Avant la v0.876, la lettre h était seulement retirée : « 120h30 » devenait 12 030 heures.
 * Tout autre texte est rendu tel quel : le contrôle du champ le refuse avec son propre message.
 */
export function heuresSaisies(v: string): string {
  const t = typedNumber(v, "");
  const m = /^(\d{1,10})\s*h\s*(\d{2})?$/i.exec(t);
  if (!m) return t;
  if (m[2] === undefined) return m[1]!;
  const minutes = Number(m[2]);
  if (minutes > 59) return t;
  // Centièmes d'heure, au plus proche (les durées sont enregistrées avec deux décimales).
  const cents = String(Math.round((minutes * 100) / 60)).padStart(2, "0");
  return cents === "00" ? m[1]! : `${m[1]}.${cents.replace(/0$/, "")}`;
}
