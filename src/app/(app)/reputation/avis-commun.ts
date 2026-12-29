/** Page Avis : filtres et adresses communs (voir `page.tsx`). */
import { REVIEW_FILTERS, listReviews } from "@/lib/services/marketing/reputation-lecture";

/**
 * Avis affichés par page : les 5 derniers par défaut, réglable 5 / 10 / 20 / 50 / 100 (v0.569, demande du porteur :
 * « que les 5 derniers, trop long »).
 */
export const PER_PAGE_CHOICES = [5, 10, 20, 50, 100] as const;
export const DEFAULT_PER_PAGE = 5;
export const LABEL: Record<string, string> = {
  a_repondre: "À répondre",
  a_relire: "À relire",
  negatifs: "Négatifs (1-2 ★)",
  tous: "Tous",
  transmis: "Transmis à moi",
};

export type Lecture = Awaited<ReturnType<typeof listReviews>>;
export type Filtre = (typeof REVIEW_FILTERS)[number];
export type Theme = Lecture["rows"][number]["themes"][number];
/** Adresse de la page avec un filtre, un thème, une page et un nombre d'avis. */
export type Lien = (f: string, t?: string, p?: number | "tout", n?: number) => string;
