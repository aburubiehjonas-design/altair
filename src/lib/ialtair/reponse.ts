/**
 * Réponse d'IA.LTAIR (v0.907) : des blocs, un par sujet. Chaque chiffre est un `Figure` déjà calculé par ALTAIR (source,
 * formule, période, fiabilité) ; le texte est écrit par des règles à partir de ces chiffres, jamais l'inverse.
 * La réponse est enregistrée telle quelle dans l'historique : ce fichier fixe aussi sa forme.
 */
import { Money, figureChange, formatEUR, type Figure } from "@/lib/finance";
import type { IntentionId } from "./intentions";
import type { PeriodeLue } from "./periode";

export type Ton = "alerte" | "attention" | "bon" | "info";
export interface Constat {
  ton: Ton;
  titre: string;
  texte: string;
  /** Impact chiffré, seulement s'il est calculable. */
  impact?: Figure | null;
  lien?: Lien;
}
export interface Lien {
  href: string;
  label: string;
}
export interface Chiffre {
  figure: Figure;
  avant?: Figure;
  avantDit?: string;
  an?: Figure;
  anDit?: string;
  /** Un coût : une baisse est une bonne nouvelle. */
  baisseBonne?: boolean;
}
export interface Tableau {
  titre?: string;
  colonnes: string[];
  lignes: string[][];
  /** Colonnes de nombres, alignées à droite. */
  nombres?: number[];
  /** Lignes non montrées, dites en toutes lettres. */
  reste?: string;
}
/** « sure » : tout est connu ; « partielle » : il manque des données, dites dans `aSavoir` ; « absente » : pas de réponse chiffrée. */
export type Certitude = "sure" | "partielle" | "absente";

export interface Bloc {
  sujet: IntentionId | "refus" | "module" | "incompris" | "erreur";
  titre: string;
  /** Période et établissements réellement utilisés. */
  portee: string | null;
  /** Une autre période a répondu (« le mois dernier ») : la question suivante part d'elle. */
  repond?: string;
  texte: string;
  points?: string[];
  chiffres?: Chiffre[];
  constats?: Constat[];
  tableau?: Tableau;
  aSavoir?: string[];
  sources?: string[];
  liens?: Lien[];
  certitude: Certitude;
}

export interface Contexte {
  sujets: IntentionId[];
  /** Morceau de question qui donnait la période, relu à la date du jour. */
  periode: string | null;
  /** Question d'avant, si elle visait un produit, un fournisseur, un service… : « et la semaine dernière ? » le garde. */
  precision?: string | null;
  /** Question d'avant, en mots simplifiés : « pourquoi ? » ou « qui ? » la reposent telle quelle. */
  question?: string | null;
  /** Période de la réponse encore d'avant, sur le même sujet : « lequel est le meilleur ? » compare les deux. */
  periodeAvant?: string | null;
  /** La période comparée dans cette réponse : « compare novembre et octobre », puis « en couverts ? ». */
  contre?: string | null;
  /** Le prix de vente qui vient d'être calculé : « et avec 75 % de marge ? » le refait. */
  calcul?: string | null;
  /** La réponse d'avant était un refus : « pourquoi ? » le répète au lieu de parler du sujet encore d'avant. */
  refus?: { titre: string; texte: string } | null;
  /** La question qui vient d'être posée, même si sa réponse n'avait pas de chiffre : « qui j'appelle ? » après une panne. */
  derniere?: string | null;
  /** Établissements choisis (identifiants) ; null = tous. */
  etablissement: string | null;
}
export interface Reponse {
  v: 1;
  blocs: Bloc[];
  suites: string[];
  contexte: Contexte | null;
}

/** Valeur d'un chiffre en texte ; « donnée manquante » si elle est inconnue. */
export function valeur(f: Figure): string {
  if (f.value === null) return "donnée manquante";
  if (f.unit === "EUR" || f.unit === "EUR_per_cover") return formatEUR(Money.of(f.value));
  if (f.unit === "percent") return `${f.value.replace(".", ",")} %`;
  if (f.unit === "minutes") return heures(Number(f.value));
  const [n, dec] = f.value.split(".");
  return `${n!.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")}${dec && !/^0+$/.test(dec) ? `,${dec}` : ""}`;
}
export const heures = (minutes: number) =>
  `${Math.trunc(minutes / 60)} h${minutes % 60 ? ` ${String(Math.abs(minutes % 60)).padStart(2, "0")}` : ""}`;

/** « Mois d'avant » devient « au mois d'avant », « Semaine d'avant » « à la semaine d'avant ». */
export const article = (dit: string) => {
  const d = minuscule(dit);
  if (/^(?:l'|la |les )/.test(d)) return `à ${d}`.replace(/^à les /, "aux ");
  if (/^mêmes /.test(d)) return `aux ${d}`;
  if (/^(?:même (?!semaine|période)|mois|trimestre|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)/.test(d))
    return `au ${d}`;
  if (/^mêmes /.test(d)) return `aux ${d}`;
  if (/^(?:semaine|même|période)/.test(d)) return `à la ${d}`;
  if (/^du \d/.test(d)) return `à la période ${d}`;
  if (/^le /.test(d)) return `au ${d.slice(3)}`;
  return `à ${d}`;
};

/** « en hausse de 4,2 % par rapport à … », « stable… » ; null si l'une des deux valeurs manque. */
export function evolution(f: Figure, avant: Figure | undefined, dit: string): string | null {
  if (!avant) return null;
  const c = figureChange(f, avant);
  if (!c.text || !c.direction) return null;
  const ref = `par rapport ${article(dit)}`;
  if (c.direction === "flat") return `stable ${ref}`;
  return `${c.text.replace(/^-/, "−")} ${ref}`;
}

export const minuscule = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** Avertissements des chiffres, sans doublon, sans la mention générale répétée partout. */
export function avertissements(figures: readonly (Figure | undefined)[], max = 4): string[] {
  const out: string[] = [];
  for (const f of figures)
    for (const w of f?.warnings ?? []) if (!/^Estimation de gestion/.test(w) && !out.includes(w)) out.push(w);
  return out.slice(0, max);
}
export function sourcesDe(figures: readonly (Figure | undefined)[]): string[] {
  return [...new Set(figures.flatMap((f) => (f && f.value !== null ? f.sources : [])))];
}
/** Sûre si tous les chiffres sont connus et fiables, absente si aucun ne l'est, partielle sinon. */
export function certitudeDe(figures: readonly Figure[]): Certitude {
  if (!figures.length) return "sure";
  if (figures.every((f) => f.value === null)) return "absente";
  return figures.every((f) => f.value !== null && f.reliability !== "low" && f.reliability !== "none")
    ? "sure"
    : "partielle";
}

export interface FigureSimple {
  key: string;
  label: string;
  value: string | null;
  unit: Figure["unit"];
  formula: string;
  sources: string[];
  period: PeriodeLue["period"];
  isDemo: boolean;
  status?: Figure["status"];
  reliability?: Figure["reliability"];
  warnings?: string[];
}
/** Chiffre assemblé par IA.LTAIR (total d'une liste déjà calculée) : même traçabilité que les autres. */
export function chiffre(i: FigureSimple): Figure {
  return {
    key: i.key,
    label: i.label,
    value: i.value,
    unit: i.unit,
    status: i.value === null ? "missing" : (i.status ?? "real_unvalidated"),
    reliability: i.value === null ? "none" : (i.reliability ?? "medium"),
    formula: i.formula,
    sources: i.sources,
    period: i.period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: i.warnings ?? [],
    isDemo: i.isDemo,
  };
}

const FORME = (r: unknown): r is Reponse =>
  !!r && typeof r === "object" && (r as Reponse).v === 1 && Array.isArray((r as Reponse).blocs);
/** Réponse relue de l'historique ; null si sa forme n'est pas celle attendue (ancienne conversation de l'assistant retiré). */
export function relireReponse(outils: unknown): Reponse | null {
  if (!Array.isArray(outils)) return null;
  const o = (outils as { name?: unknown; input?: unknown }[]).find((x) => x?.name === "ialtair");
  return FORME(o?.input) ? o.input : null;
}

/** Texte simple d'une réponse : copier dans un message, lire à voix haute, titre de l'historique. */
export function enTexte(r: Reponse): string {
  return r.blocs
    .map((b) =>
      [
        `${b.titre}${b.portee ? ` (${b.portee})` : ""}`,
        b.texte,
        ...(b.points ?? []).map((p) => `- ${p}`),
        ...(b.chiffres ?? []).map((c) => `- ${c.figure.label} : ${valeur(c.figure)}`),
        ...(b.constats ?? []).map((c) => `- ${c.titre} : ${c.texte}`),
        ...(b.tableau ? b.tableau.lignes.map((l) => `- ${l.join(" · ")}`) : []),
        ...(b.aSavoir?.length ? [`À savoir : ${b.aSavoir.join(" ")}`] : []),
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}
