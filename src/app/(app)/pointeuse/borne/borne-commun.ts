/** Ce que partagent les blocs de la borne : types, couleurs des états et écriture des horaires. */
import { sansAccent } from "@/lib/format/sans-accent";
import { type ClockKind } from "@/lib/team/clock";
import { type KioskStatus } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/team/emargement";
import { dateFr } from "@/lib/format/premier-du-mois";

export type PhotoMode = "jamais" | "hasard" | "toujours";
export type Board = { cards: KioskCard[]; day: string; syncedAt: string; photoMode: PhotoMode };
export type Step = "detail" | "photo" | "signature";
export type Flow = {
  /** Numéro du geste : une réponse tardive ne touche jamais la fiche ouverte ensuite par quelqu'un d'autre. */
  id: number;
  card: KioskCard;
  step: Step;
  kind: ClockKind | null;
  photo: string | null;
  signature: string | null;
  mealTaken: boolean;
};
export type Result = { tone: "ok" | "error" | "offline"; text: string } | null;

export const STATUS_CLASS: Record<KioskStatus, string> = {
  en_retard: "bg-danger/12 text-danger",
  absent: "bg-danger/12 text-danger",
  en_cours: "bg-success/12 text-success",
  en_pause: "bg-warning/12 text-warning",
  termine: "bg-surface-3 text-muted",
  a_venir: "bg-info/12 text-info",
  sans_shift: "bg-surface-3 text-muted",
};
export const fmtTime = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d);
export const fmtDayTime = (iso: string) => {
  const d = new Date(iso);
  const day = dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(d);
  return `${day} à ${fmtTime(d).replace(":", " h ")}`;
};
export const plannedText = (c: KioskCard) =>
  c.planned.length ? c.planned.map((p) => `${p.start} - ${p.end}`).join(" et ") : null;
export const plannedBreak = (c: KioskCard) => c.planned.reduce((t, p) => t + p.breakMinutes, 0);
export const fold = (s: string) => sansAccent(s).toUpperCase();
