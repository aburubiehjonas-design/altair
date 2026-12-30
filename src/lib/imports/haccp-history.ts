/**
 * Import de l'historique HACCP d'un autre logiciel : lecture des tableaux (fonctions pures, sans base ni processus).
 *
 * Aucun format de logiciel n'est supposé : le registre est reconnu par le nom du fichier, le titre et les colonnes ; les
 * colonnes par leurs libellés usuels. Règles d'intégrité :
 * - rien n'est inventé ni recalculé : une conformité absente du fichier reste « non indiquée » ;
 * - une ligne sans date lisible, ou datée dans le futur, n'est pas importée, elle est comptée et montrée ;
 * - une colonne non reconnue n'est pas perdue : son contenu est ajouté au détail de la ligne.
 */
import { contenuDe } from "@/lib/files/balises";
import { D } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import { formatTemperature } from "@/lib/haccp/rules";
import { isCalendarDay } from "@/lib/format/date-heure";
import { normalizeLabel } from "./price-list";
import { jourEnChiffres } from "@/lib/format/jour-en-lettres";
import { valeurDe } from "@/lib/format/dictionnaire";
import { LIGNES_PAR_ETAPE, dUnTrait, type Etapes } from "./par-etapes";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

export class HaccpImportError extends DomainError {}

export const IMPORT_KINDS = [
  { code: "temperatures", label: "Relevés de température" },
  { code: "nettoyage", label: "Nettoyage" },
  { code: "receptions", label: "Réceptions" },
  { code: "tracabilite", label: "Traçabilité" },
  { code: "huiles", label: "Huiles de friture" },
  { code: "checklists", label: "Listes de contrôle" },
  { code: "produit", label: "Températures produit" },
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number]["code"];
export const isImportKind = (v: string): v is ImportKind => IMPORT_KINDS.some((k) => k.code === v);
/** Fichier avec plusieurs registres (un par onglet) : code gardé sur l'import, chaque ligne garde le sien. */
export const MIXED = "mixte";
export const importKindLabel = (code: string) =>
  code === MIXED ? "Plusieurs registres" : (IMPORT_KINDS.find((k) => k.code === code)?.label ?? code);

export type ImportTable = { name: string; rows: string[][] };
export type ImportedRow = {
  kind: ImportKind;
  /** Jour et heure de Paris écrits dans le fichier. */
  day: string;
  time: string | null;
  item: string;
  detail: string;
  value: string;
  conform: boolean | null;
  action: string | null;
  comment: string | null;
  by: string | null;
};
export type UnreadableRow = { line: number; reason: string; text: string };
export type ParsedHistory = {
  /** Registres trouvés, dans l'ordre du fichier (un classeur peut en avoir un par onglet) ; vide : à choisir. */
  kinds: ImportKind[];
  rows: ImportedRow[];
  unreadable: UnreadableRow[];
};

/* ───────────── Colonnes ───────────── */

type Field =
  | "at"
  | "time"
  | "item"
  | "zone"
  | "type"
  | "temperature"
  | "temperature2"
  | "conform"
  | "status"
  | "action"
  | "comment"
  | "by"
  | "supplier"
  | "product"
  | "lot"
  | "dlc"
  | "brand"
  | "weight"
  | "note"
  | "usage"
  | "polar"
  | "checklist"
  | "frequency"
  | "production"
  | "allergens"
  | "yes"
  | "no"
  | "skipped"
  | "ignore";

/** Titre entier qui annonce un écart sans dire « conforme », suivi ou non de « (O/N) ». */
const TITRE_ECART = /^((nb |nombre de )?n ?c|ecarts?( constates?)?|anomalies?( constatees?)?|hors normes?)( o n)?$/;

/** Libellé de colonne (sans accents ni ponctuation) → champ. Ordre important : la première règle qui convient l'emporte. */
const RULES: [Field, RegExp][] = [
  [
    "ignore",
    /^(actions?|photos?|images?|id|n|date de creation|cree le|created at|signature|voir|details? des points.*)$/,
  ],
  ["comment", /\bmotifs?\b|\binformations? (additionnelles?|complementaires?)\b/],
  ["conform", new RegExp(`\\b(conformes?|conformites?|conformity|compliant)\\b|${TITRE_ECART.source}`)],
  ["action", /\b(action corrective|actions correctives|mesure corrective|correction|corrective action)\b/],
  ["dlc", /\b(dlc|ddm|dluo|date limite|peremption|expiration|a consommer)\b/],
  ["yes", /^(oui|yes)$/],
  ["no", /^(non|no)$/],
  ["skipped", /^non (evalues?|renseignes?|applicables?)$/],
  ["note", /\b(bon de livraison|n bl|bl|numero de bl|delivery note)\b/],
  ["time", /^(heure|heure du releve|heure de controle|heure du controle|time)$/],
  [
    "at",
    /^(date.*|horodatage|jour|le|effectue le|realise le|fait le|releve (le|du)|controle (le|du)|recu le|enregistre le|timestamp|created on|debut)$/,
  ],
  ["polar", /\b(polarite|polaires?|tpm|composes polaires|polar)\b/],
  ["temperature2", /\b(temperature|temp|t c|t)\b.*\b(fin|finale|final|sortie|arrivee|apres|end)\b/],
  ["temperature", /\b(temperature|temperatures|temp|t c)\b|^(t|releve|valeur|mesure|t releve)$/],
  [
    "by",
    /\b(fait par|realise par|effectue par|controle par|releve par|saisi par|enregistre par|par|utilisateur|operateur|operatrice|employe|salarie|auteur|responsable|preparateur|collaborateur|user|done by)\b/,
  ],
  ["comment", /\b(commentaires?|remarques?|observations?|notes?|comment|precisions?)\b/],
  ["supplier", /\b(fournisseurs?|supplier|livreur|transporteur)\b/],
  ["lot", /\b(lot|lots|batch)\b/],
  ["checklist", /\b(checklists?|check list|liste de controle|questionnaire)\b/],
  ["production", /\b(nom de la production|production|recette|preparation|plat)\b/],
  ["type", /^type\b|\btype (d |de |du )/],
  ["frequency", /\b(frequence|periodicite)\b/],
  ["zone", /\b(zone|local|locaux|piece|emplacement|lieu|secteur)\b/],
  ["brand", /\b(marque|brand)\b/],
  ["weight", /\b(poids|volume|quantite|weight)\b/],
  ["usage", /\b(utilisation|usage)\b/],
  ["allergens", /\ballergenes?\b/],
  ["product", /\b(produits?|denrees?|articles?|designation|libelle|product)\b/],
  [
    "item",
    /\b(equipements?|enceintes?|appareils?|frigos?|refrigerateurs?|congelateurs?|chambres? froides?|bacs?|friteuses?|postes?|taches?|surfaces?|elements?|operations?|materiels?|equipment|nom)\b/,
  ],
  ["status", /\b(statut|etat|resultats?|fait|resume|status|decision|refusee?|acceptee?)\b/],
];

export function classifyColumn(header: string): Field | null {
  const h = normalizeLabel(header.replace(/°/g, " "));
  if (!h) return null;
  for (const [f, re] of RULES) if (re.test(h)) return f;
  return null;
}

type Cols = { byField: Partial<Record<Field, number[]>>; labels: string[]; known: Set<number> };

function headerOf(cells: string[]): Cols | null {
  const byField: Partial<Record<Field, number[]>> = {};
  const known = new Set<number>();
  cells.forEach((c, i) => {
    const f = classifyColumn(c ?? "");
    if (!f) return;
    known.add(i);
    (byField[f] ??= []).push(i);
  });
  const useful = Object.keys(byField).filter((f) => f !== "ignore").length;
  // Un en-tête : une colonne de date et au moins deux autres colonnes reconnues, sans aucune date dans la ligne.
  if (!byField.at || useful < 3 || cells.some((c) => parseMoment(c ?? "", null) !== null)) return null;
  return { byField, labels: cells.map((c) => (c ?? "").replace(/\s+/g, " ").trim()), known };
}

/* ───────────── Registre ───────────── */

/** Registre d'après un titre (nom de fichier, d'onglet, ligne au-dessus du tableau). */
export function kindFromTitle(raw: string): ImportKind | null {
  const t = normalizeLabel(raw);
  if (/\b(nettoyages?|desinfection|cleaning)\b/.test(t)) return "nettoyage";
  if (/\b(huiles?|friteuses?|friture)\b/.test(t)) return "huiles";
  if (/\b(receptions?|livraisons?|deliver(y|ies))\b/.test(t)) return "receptions";
  if (/\b(tracabilite|etiquettes?|traceability)\b/.test(t)) return "tracabilite";
  if (/\b(checklists?|check lists?|listes? de controle)\b/.test(t)) return "checklists";
  if (/\btemperatures? (des )?(produits?|plats?)\b|\b(refroidissements?|remise en temperature|cuisson)\b/.test(t))
    return "produit";
  if (/\b(temperatures?|releves?|equipements?|frigos?)\b/.test(t)) return "temperatures";
  return null;
}

function kindFromColumns(c: Cols): ImportKind | null {
  const has = (f: Field) => !!c.byField[f];
  const label = normalizeLabel(c.labels.join(" "));
  if (has("polar") || /\b(huiles?|friteuses?)\b/.test(label)) return "huiles";
  if (has("checklist")) return "checklists";
  if (has("supplier") && (has("temperature") || has("note") || has("conform")) && !has("usage")) return "receptions";
  if (has("lot") || has("dlc") || has("usage")) return "tracabilite";
  if (has("temperature"))
    return has("product") || has("temperature2") || has("production") ? "produit" : has("item") ? "temperatures" : null;
  if (has("zone") || /\b(postes?|taches?|surfaces?)\b/.test(label)) return "nettoyage";
  return null;
}

/* ───────────── Valeurs ───────────── */

const p2 = (n: number) => String(n).padStart(2, "0");

/**
 * « 07/11/2026 08:42 », « 2026-11-07T08:42:13 », « 07/11/26 à 08h42 » → jour et heure écrits dans le fichier (heure de
 * Paris). `timeCell` : colonne « Heure » séparée. null : illisible. Jamais d'interprétation à l'américaine (mois/jour).
 */
export function parseMoment(raw: string, timeCell: string | null): { day: string; time: string | null } | null {
  const v = jourEnChiffres(raw.replace(/[\s  ]+/g, " ").trim());
  if (/\b(am|pm)\b/i.test(v)) return null;
  const jour = "(?:(?:lun|mar|mer|jeu|ven|sam|dim)[a-z.]*,? )?";
  const heure = "(?:(?:T| ?à ?| ?- ?| )(\\d{1,2})[:hH](\\d{2})(?::\\d{2})?(?:\\.\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?)?";
  let y: number, m: number, d: number, hh: string | undefined, mm: string | undefined;
  let r = new RegExp(`^${jour}(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})${heure}$`, "i").exec(v);
  if (r) {
    [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
    if (y < 100) y += 2000;
  } else {
    r = new RegExp(`^(\\d{4})[/.-](\\d{1,2})[/.-](\\d{1,2})${heure}$`, "i").exec(v);
    if (!r) return null;
    [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  }
  [hh, mm] = [r[4], r[5]];
  const day = `${y}-${p2(m)}-${p2(d)}`;
  if (!isCalendarDay(day) || y < 2000) return null;
  if (hh === undefined && timeCell) {
    const t = /^(\d{1,2})[:hH](\d{2})?(?::\d{2})?$/.exec(timeCell.trim());
    if (t) [hh, mm] = [t[1], t[2] ?? "00"];
  }
  if (hh === undefined || mm === undefined) return { day, time: null };
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return { day, time: `${p2(Number(hh))}:${mm}` };
}

/** « -22.00 », « 3,5 °C », « +4° » → texte affiché (« −22 °C ») ; un texte qui n'est pas un nombre reste tel quel. */
export function temperatureText(raw: string): string {
  const v = raw.trim();
  const n = v.replace(/[−–]/g, "-").replace(/\s+/g, "").replace(/°?c?$/i, "").replace(",", ".");
  return /^[+-]?\d{1,3}(\.\d+)?$/.test(n) ? formatTemperature(new D(n.replace(/^\+/, "")).toFixed()) : v;
}

type Sens = "direct" | "inverse" | "ambigu";

/**
 * Sens d'un titre de colonne. « Non conforme », « Produit non conforme ? », « NC », « Écart », « Refusé » : un « Oui » y annonce
 * un écart. « Non-conformité corrigée » ne dit pas si le relevé est conforme : ambigu, la case est gardée sans être jugée.
 */
export function sensDuTitre(label: string): Sens {
  const n = normalizeLabel(label);
  const non = /\b(non|pas) conform(es?|ites?)\b/;
  if (!non.test(n) && !TITRE_ECART.test(n) && !/^refus(e|ee|es|ees)?( o n)?$/.test(n)) return "direct";
  // « Sans non-conformité », « Conforme / Non conforme » : « Oui » y veut dire conforme.
  if (/^(sans|aucune?|absence)\b/.test(n) || /\bconform(es?|ites?)\b/.test(n.replace(non, " "))) return "direct";
  return /\b(corrige|traite|leve|resolu|clos|cloture|signale|transmis|repare)(e|es|ee|ees|s)?\b/.test(n)
    ? "ambigu"
    : "inverse";
}
const titreInverse = (label: string) => sensDuTitre(label) !== "direct";

/**
 * Conformité d'une case, d'après le titre de sa colonne. `parPaire` : « Conforme » et « Non conforme » côte à côte, où une
 * croix est une case cochée. Sans elle, une croix seule reste ambiguë.
 */
export function conformeSelonTitre(label: string, raw: string, parPaire = false): boolean | null {
  // « Conforme (O/N) » : le titre annonce que la réponse est abrégée. Sans lui, « N » ou « O » seuls restent non jugés.
  const abrege = / o n$/.test(normalizeLabel(label)) ? { o: "oui", n: "non" }[raw.trim().toLowerCase()] : undefined;
  const v = abrege ?? raw.trim();
  const sens = sensDuTitre(label);
  if (sens === "direct") return parPaire && /^([x✓✔✅☑✗✘❌✕×☒])$/iu.test(v) ? true : parseConform(v);
  const n = normalizeLabel(v);
  // Le mot entier est écrit dans la case (« Conforme », « NC ») : il dit la même chose sous tous les titres.
  if (/^(non )?conforme$|^(c|nc|refuse|refusee|accepte|acceptee)$/.test(n)) return parseConform(v);
  if (sens === "ambigu") return null;
  if (/^[✓✔✅☑☒x]$/iu.test(v) || (parPaire && /^[✗✘❌✕×]$/u.test(v))) return false;
  if (/^(oui|yes|true|vrai)$/.test(n)) return false;
  if (/^(non|no|false|faux|aucune?|neant|ras)$/.test(n)) return true;
  // Un nombre compte des écarts ; sous « Écart », il peut aussi être une différence de température.
  if (/^\d+$/.test(v) && !/^ecart/.test(normalizeLabel(label))) return Number(v) === 0;
  return null;
}

/** Conformité écrite dans le fichier ; null si vide ou non comprise. */
export function parseConform(raw: string): boolean | null {
  const v = raw.trim();
  if (/^[✓✔✅☑]/u.test(v)) return true;
  if (/^[✗✘❌✕×☒]/u.test(v)) return false;
  const n = normalizeLabel(v);
  // « Oui / Non », « C / NC » : le choix imprimé du formulaire, que personne n'a coché (C12-415).
  if (/^(oui non|non oui|c nc|conforme non conforme|ok ko|ok nok)$/.test(n)) return null;
  // « Non renseigné » n'est pas un écart : personne n'a répondu.
  if (/^non (evalue|renseigne|applicable|controle|verifie|concerne|mesure|precise|indique|communique)/.test(n))
    return null;
  // Un chiffre ou une lettre ne vaut réponse que seul dans sa case : « 1 Oui 1 Non » n'est pas « oui ».
  if (/^(0|nc)$/.test(n)) return false;
  if (/^(1|c|v)$/.test(n)) return true;
  if (/^(non|no|nok|ko|false|faux|refuse|refusee|rejete|insatisfaisante?|hors plage)\b|\b(non|pas) conforme\b/.test(n))
    return false;
  if (/^(oui|yes|ok|true|vrai|([a-z0-9] )?conforme|accepte|acceptee|valide|satisfaisante?)\b/.test(n)) return true;
  return null;
}

/** « 2 Oui 0 Non 0 Non évalué » → non conforme au premier « Non », conforme si tout est « Oui », sinon non indiqué. */
export function checklistConform(raw: string): boolean | null {
  const court = raw.slice(0, 200);
  const n = (re: RegExp) => Number(re.exec(court)?.[1] ?? 0);
  if (n(/(\d+)\s*(?:[^\w\s]\s*)?non(?!\s*[ée]valu)/i) > 0) return false;
  return n(/(\d+)\s*(?:[^\w\s]\s*)?oui/i) > 0 && n(/(\d+)\s*(?:[^\w\s]\s*)?non\s*[ée]valu/i) === 0 ? true : null;
}

/** Plage de l'équipement : « Frigo [0.00°C->4.00°C] » → « Frigo (0 °C à 4 °C) ». */
const equipmentType = (raw: string) =>
  raw
    .slice(0, 500)
    .replace(
      /\[\s*([-+\d.,]+)\s*°?C?\s*->\s*([-+\d.,]+)\s*°?C?\s*\]/i,
      (_, a: string, b: string) => `(${temperatureText(a)} à ${temperatureText(b)})`,
    );

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/* ───────────── Lecture ───────────── */

/** Ce qu'une ligne dit de l'élément contrôlé ; `conform` seulement quand le registre le précise lui-même. */
type Lecture = { item: string; value: string; detail: string[]; conform?: boolean | null };
interface LigneLue {
  one: (f: Field) => string;
  all: (f: Field) => string[];
  /** Champs utilisés par le registre : ils ne reviennent pas dans le détail. */
  take: (...f: Field[]) => void;
  lot: string;
  dlc: string;
  temps: string[];
  status: () => string;
  etats: () => (boolean | null)[];
  conform: boolean | null;
}
const verdictDe = (oks: readonly (boolean | null)[]) =>
  oks.includes(false) ? false : oks.includes(true) ? true : null;

/** Chaque registre range ses colonnes à sa façon ; un texte rendu = la ligne est écartée, et pourquoi. */
const LECTURES: Record<ImportKind, (l: LigneLue) => Lecture | string> = {
  temperatures: ({ one, all, take }) => {
    take("item", "type", "temperature");
    const detail: string[] = [];
    const item = one("item") || one("type");
    if (one("item")) detail.push(equipmentType(one("type")));
    const value = all("temperature").map(temperatureText).join(" · ");
    if (!value) return "température absente";
    return { item, value, detail };
  },
  nettoyage: ({ one, take }) => {
    take("item", "zone", "frequency", "status");
    const detail: string[] = [];
    const item = [one("zone"), one("item")].filter(Boolean).join(" › ");
    detail.push(one("frequency"));
    const value = one("status") || "Fait";
    return { item, value, detail };
  },
  receptions: ({ one, all, take, lot, dlc, temps, status, conform, etats }) => {
    take("supplier", "product", "note", "lot", "dlc", "temperature", "temperature2", "status", "type");
    const detail: string[] = [];
    const item = one("supplier") || one("product");
    if (one("supplier")) detail.push(all("product").join(", "));
    detail.push(one("note") ? `BL ${one("note")}` : "", lot, dlc, one("type"), temps.length ? status() : "");
    const value = temps.join(" · ") || status();
    return { item, value, detail, conform: conform ?? verdictDe(etats()) };
  },
  tracabilite: ({ one, take, lot, dlc }) => {
    take("product", "item", "production", "usage", "lot", "brand", "supplier", "weight", "dlc");
    const detail: string[] = [];
    let item = one("product") || one("item") || one("production") || lot;
    if (one("production") && item !== one("production")) item = `${item} → ${one("production")}`;
    detail.push(one("usage"), item === lot ? "" : lot, one("brand"), one("supplier"), one("weight"));
    const value = dlc;
    return { item, value, detail };
  },
  huiles: ({ one, all, take }) => {
    take("item", "type", "temperature", "polar", "status");
    const detail: string[] = [];
    const item = one("item") || "Friteuse";
    detail.push(one("type"), one("status"));
    const value = [
      ...all("temperature").map(temperatureText),
      one("polar") ? `${one("polar").replace(/\s*%$/, "").replace(".", ",")} % composés polaires` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { item, value, detail };
  },
  checklists: ({ one, take, conform }) => {
    take("checklist", "item", "status", "yes", "no", "skipped");
    const item = one("checklist") || one("item");
    // Réponses dans une phrase (« 2 Oui 0 Non 0 Non évalué ») ou dans trois colonnes : même texte dans les deux cas.
    const value =
      one("status") ||
      [
        [one("yes"), "Oui"],
        [one("no"), "Non"],
        [one("skipped"), "Non évalué"],
      ]
        .filter(([n]) => n)
        .map((x) => x.join(" "))
        .join(" ");
    return { item, value, detail: [], conform: conform ?? checklistConform(value) };
  },
  produit: ({ one, take, lot, temps }) => {
    take("product", "item", "production", "type", "temperature", "temperature2", "lot");
    const detail: string[] = [];
    const item = one("product") || one("production") || one("item");
    detail.push(one("type"), lot);
    const value = temps.join(" → ");
    if (!value) return "température absente";
    return { item, value, detail };
  },
};

function readRow(kind: ImportKind, c: Cols, cells: string[]): Omit<ImportedRow, "kind" | "day" | "time"> | string {
  const at = (i: number) => (cells[i] ?? "").replace(/[\s ]+/g, " ").trim();
  const all = (f: Field) => (c.byField[f] ?? []).map(at).filter(Boolean);
  const one = (f: Field) => all(f)[0] ?? "";
  const lot = one("lot") ? `lot ${one("lot")}` : "";
  const dlc = one("dlc") ? `DLC ${one("dlc")}` : "";
  const temps = [...all("temperature"), ...all("temperature2")].map(temperatureText);
  // Champs utilisés par le registre ; tout autre contenu reconnu ou non est ajouté au détail, avec son libellé.
  const used = new Set<Field>(["at", "time", "ignore", "conform", "action", "comment", "by"]);
  const take = (...f: Field[]) => f.forEach((x) => used.add(x));
  // Chaque case de conformité avec son titre : « Oui » sous « Non conforme » est un écart.
  const verdicts = (f: Field) => {
    const cols = c.byField[f] ?? [];
    const paire = new Set(cols.map((i) => titreInverse(c.labels[i]!))).size > 1;
    return cols
      .filter((i) => at(i))
      .map((i) => ({ label: c.labels[i]!, raw: at(i), ok: conformeSelonTitre(c.labels[i]!, at(i), paire) }));
  };
  const status = () => {
    const i = (c.byField.status ?? []).find((k) => at(k));
    if (i === undefined) return "";
    return titreInverse(c.labels[i]!) ? `${c.labels[i]} : ${at(i)}` : at(i);
  };
  const dit = verdictDe(verdicts("conform").map((x) => x.ok));
  const lue = LECTURES[kind]({
    one,
    all,
    take,
    lot,
    dlc,
    temps,
    status,
    etats: () => verdicts("status").map((x) => x.ok),
    conform: dit,
  });
  if (typeof lue === "string") return lue;
  const { item, value, detail } = lue;
  const conform = lue.conform === undefined ? dit : lue.conform;
  // Conformité écrite mais pas comprise : gardée telle quelle, sans décider à la place du fichier.
  for (const x of verdicts("conform"))
    if (x.ok === null) detail.push(`${titreInverse(x.label) ? x.label : "Conformité"} : ${x.raw}`);
  c.labels.forEach((label, i) => {
    const f = (Object.keys(c.byField) as Field[]).find((k) => c.byField[k]!.includes(i));
    if ((f && used.has(f)) || !label || !at(i)) return;
    detail.push(`${label} : ${at(i)}`);
  });
  if (!item) return "élément absent";
  // Ligne annulée dans l'autre logiciel (nos propres exports le disent) : gardée avec son motif, sans compter comme un écart
  // ni comme un contrôle conforme (C07-248). Une faute de frappe à 30 °C revenait en non-conformité.
  const annulee = c.labels.some((label, i) => /^annulee? /.test(normalizeLabel(label)) && parseMoment(at(i), null));
  return {
    item: cut(item, 200),
    detail: cut(detail.filter(Boolean).join(" · "), 600),
    value: cut(value, 200),
    conform: annulee ? null : conform,
    action: cut(one("action"), 500) || null,
    comment: cut(all("comment").join(" · "), 500) || null,
    by: cut(one("by"), 120) || null,
  };
}

/**
 * Lit tous les tableaux d'un fichier. `forced` : registre choisi par la personne quand il n'est pas reconnu (ou mal reconnu).
 * `now` : une ligne datée après cet instant est écartée. Lève HaccpImportError si aucun tableau n'est lisible.
 */
export function parseHaccpHistory(
  fileName: string,
  tables: ImportTable[],
  forced: ImportKind | null,
  now: { day: string; time: string },
): ParsedHistory {
  return dUnTrait(etapesHaccpHistory(fileName, tables, forced, now));
}

/** La même lecture, en étapes : voir `par-etapes`. */
export function* etapesHaccpHistory(
  fileName: string,
  tables: ImportTable[],
  forced: ImportKind | null,
  now: { day: string; time: string },
): Etapes<ParsedHistory> {
  const rows: ImportedRow[] = [];
  const unreadable: UnreadableRow[] = [];
  const kinds: ImportKind[] = [];
  let found = false;
  for (const t of tables) {
    let cols: Cols | null = null;
    let tableKind: ImportKind | null = null;
    const lireLigne = (raws: (typeof t.rows)[number], i: number) => {
      // Certains exports laissent des codes HTML dans leurs cellules (« L&#039;Office »).
      const cells = Array.from(raws, (x) => unescapeMarkup(x ?? ""));
      const header = headerOf(cells);
      if (header) {
        found = true;
        cols = header;
        const titles = t.rows.slice(Math.max(0, i - 5), i).map((r) => r.join(" "));
        const named = [...titles, t.name, fileName].map(kindFromTitle).find((k): k is ImportKind => k !== null) ?? null;
        // Un titre précis l'emporte sur les colonnes ; « température » est trop vague pour ça.
        const seen = (named !== "temperatures" ? named : null) ?? kindFromColumns(header) ?? named;
        tableKind = forced ?? seen;
        if (tableKind && !kinds.includes(tableKind)) kinds.push(tableKind);
        return;
      }
      if (!cols || !cells.some((x) => (x ?? "").trim())) return;
      const c = cols;
      const text = cut(cells.filter((x) => (x ?? "").trim()).join(" · "), 120);
      if (!tableKind) return; // Registre inconnu : la page demande de le choisir.
      const raw = cells[c.byField.at![0]!] ?? "";
      const at = parseMoment(raw, c.byField.time ? (cells[c.byField.time[0]!] ?? null) : null);
      if (!at) {
        // Pied de tableau (« Total », numéro de page) : une seule cellule remplie et pas de date, rien à signaler.
        if (cells.filter((x) => (x ?? "").trim()).length > 1)
          unreadable.push({ line: i + 1, reason: raw.trim() ? "date illisible" : "date absente", text });
        return;
      }
      if (at.day > now.day || (at.day === now.day && at.time !== null && at.time > now.time)) {
        unreadable.push({ line: i + 1, reason: "date dans le futur", text });
        return;
      }
      const r = readRow(tableKind, c, cells);
      if (typeof r === "string") unreadable.push({ line: i + 1, reason: r, text });
      else rows.push({ kind: tableKind, ...at, ...r });
      if (rows.length > MAX_IMPORT_ROWS)
        throw new HaccpImportError(
          `Plus de ${MAX_IMPORT_ROWS.toLocaleString("fr-FR")} lignes : exportez une période plus courte.`,
        );
    };
    for (const [i, raws] of t.rows.entries()) {
      if (i % LIGNES_PAR_ETAPE === LIGNES_PAR_ETAPE - 1) yield;
      lireLigne(raws, i);
    }
  }
  if (!found)
    throw new HaccpImportError("Aucun tableau reconnu : il faut une ligne de titres avec une colonne « Date ».");
  return { kinds, rows, unreadable };
}

/** Comparaisons de deux lignes du même instant au plus, dans « sansJumeaux ». */
const MAX_TWIN_PAIRS = 1_000_000;

/** Texte d'identité d'une ligne : la même ligne exportée deux fois (ou en Excel puis en PDF) donne le même texte. */
export const dedupText = (r: ImportedRow): string =>
  [
    r.kind,
    r.day,
    r.time ?? "",
    ...[r.item, r.detail, r.value].map(normalizeLabel),
    r.value.includes("−") ? "-" : "",
  ].join("|");

/**
 * Lignes d'un fichier que l'autre format (Excel ou PDF) n'a pas déjà données. Le texte change un peu d'un format à
 * l'autre : l'instant et le registre suffisent tant que l'autre format a au moins autant de lignes à cette minute (ou ce
 * jour, sans heure). S'il en a moins, l'élément départage : cinq nettoyages sans heure ne disparaissent plus parce que
 * l'autre fichier en avait un ce jour-là (C01-182).
 */
export function sansJumeaux(
  rows: readonly ImportedRow[],
  others: readonly { kind: string; day: string; time: string; item: string }[],
): Set<ImportedRow> {
  const group = <T extends { kind: string; day: string; time: string | null }>(list: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of list) {
      const k = `${r.kind}|${r.day}|${r.time ?? ""}`;
      const g = m.get(k);
      if (g) g.push(r);
      else m.set(k, [r]);
    }
    return m;
  };
  const there = group(others),
    out = new Set<ImportedRow>();
  for (const [k, here] of group(rows)) {
    const left = (there.get(k) ?? []).map((o) => normalizeLabel(o.item));
    if (left.length >= here.length) continue;
    // Des milliers de lignes au même instant : même nom exact seulement, les comparer deux à deux bloquait le serveur (C13-179).
    if (left.length * here.length > MAX_TWIN_PAIRS) {
      const count = new Map<string, number>();
      for (const o of left) count.set(o, (count.get(o) ?? 0) + 1);
      for (const r of here) {
        const name = normalizeLabel(r.item);
        const n = count.get(name) ?? 0;
        if (n) count.set(name, n - 1);
        else out.add(r);
      }
      continue;
    }
    for (const r of here) {
      const name = normalizeLabel(r.item);
      const i = left.findIndex((o) => o === name || (!!o && !!name && (o.startsWith(name) || name.startsWith(o))));
      if (i >= 0) left.splice(i, 1);
      else out.add(r);
    }
  }
  return out;
}

export function periodOf(days: readonly string[]): { from: string; to: string } | null {
  if (!days.length) return null;
  let from = days[0]!,
    to = days[0]!;
  for (const d of days) {
    if (d < from) from = d;
    if (d > to) to = d;
  }
  return { from, to };
}

/** Dates « JJ/MM/AAAA » d'un texte (PDF gardé tel quel), jamais après `today`. */
export const datesInText = (text: string, today: string): string[] =>
  [...text.matchAll(/(?<!\d)(\d{2})[/.-](\d{2})[/.-](\d{4})(?!\d)/g)]
    .map((m) => `${m[3]}-${m[2]}-${m[1]}`)
    .filter((d) => isCalendarDay(d) && d >= "2000-01-01" && d <= today);

/* ───────────── Faux Excel (.xls) : tableau HTML ou XML 2003 ───────────── */

const ENT: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  deg: "°",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  agrave: "à",
  acirc: "â",
  ccedil: "ç",
  ocirc: "ô",
  icirc: "î",
  ucirc: "û",
  ugrave: "ù",
  Eacute: "É",
  Egrave: "È",
  rsquo: "’",
  minus: "−",
  check: "✓",
  cross: "✗",
};
export const unescapeMarkup = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] !== "#") return valeurDe(ENT, e) ?? valeurDe(ENT, e.toLowerCase()) ?? whole;
    const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
const strip = (s: string) =>
  unescapeMarkup(s.replace(/<br\s*\/?>/gi, " ").replace(/<[^<>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** Cases d'un faux Excel au plus : un fichier de 5 Mo ordinaire en compte quelques centaines de milliers (C13-178). */
const MAX_MARKUP_CELLS = 1_000_000;

/** Beaucoup de logiciels nomment « .xls » un tableau HTML : lu directement, sans conversion (dates laissées telles quelles). */
export function readMarkupTable(text: string): ImportTable[] {
  let cases = 0;
  const count = (n: number) => {
    if ((cases += n) > MAX_MARKUP_CELLS)
      throw new HaccpImportError("Ce fichier contient trop de cases : exportez une période plus courte.");
  };
  if (/<Workbook\b/i.test(text)) {
    return text
      .split(/<Worksheet\b/i)
      .slice(1)
      .map((sheet) => ({
        name: unescapeMarkup(/ss:Name="([^"]*)"/i.exec(sheet)?.[1] ?? ""),
        rows: sheet
          .split(/<Row\b/i)
          .slice(1)
          .map((row) => {
            const cells: string[] = [];
            for (const part of row.split(/<Cell\b/i).slice(1)) {
              const idx = Number(/^[^>]*ss:Index="(\d+)"/i.exec(part)?.[1] ?? 0);
              if (idx > cells.length + 1 && idx <= 200) while (cells.length < idx - 1) cells.push("");
              const data = contenuDe(part, "Data", true) ?? "";
              cells.push(strip(data));
            }
            count(cells.length);
            return cells;
          }),
      }));
  }
  const title = strip(/<title\b[^<>]*>([^<]*)/i.exec(text)?.[1] ?? "");
  const rows = text
    .split(/<tr\b/i)
    .slice(1)
    .map((row) => {
      const cells = row
        .split(/<\/tr>/i)[0]!
        .split(/<t[dh]\b/i)
        .slice(1);
      count(cells.length);
      return cells.map((cell) => {
        const inner = cell.slice(cell.indexOf(">") + 1).split(/<\/t[dh]>/i)[0]!;
        // Conformité donnée par une icône ou une image : son texte de remplacement.
        return strip(inner) || unescapeMarkup(/\b(?:alt|title)="([^"]*)"/i.exec(inner)?.[1] ?? "").trim();
      });
    });
  return rows.length ? [{ name: title, rows }] : [];
}

/* ───────────── PDF ───────────── */

/** Textes comparés deux à deux au plus : 200 pages de 1 000 textes passent. */
const MAX_PDF_PAIRS = 200_000_000;
/** Cases d'un tableau de PDF au plus (lignes × colonnes) : 200 pages de 100 lignes et 40 colonnes passent (C13-177). */
const MAX_PDF_CELLS = 1_000_000;

/**
 * Tableau d'un PDF, d'après la position des textes : l'en-tête donne le début de chaque colonne, chaque texte va dans la
 * colonne qui commence juste avant lui. Une ligne commence à chaque date de la première colonne ; un texte plus proche
 * d'une autre ligne y est rattaché (cellule sur deux lignes). En cas de doute : aucune ligne, le PDF est gardé tel quel.
 */
export function tableFromPdfItems(pages: { str: string; x: number; y: number }[][]): ImportTable[] {
  let starts: number[] | null = null;
  let labels: string[] = [];
  const out: string[][] = [];
  const titles: string[][] = [];
  let room = MAX_PDF_PAIRS;
  let cells = MAX_PDF_CELLS;
  for (const page of pages) {
    const items = page.filter((i) => i.str.trim());
    // Document qui n'est pas un registre (des dizaines de milliers de textes par page) : gardé tel quel.
    room -= items.length ** 2;
    if (room < 0) return [];
    const lines = new Map<number, typeof items>();
    for (const it of items) {
      let y = it.y;
      for (const k of lines.keys())
        if (Math.abs(k - it.y) <= 3) {
          y = k;
          break;
        }
      const line = lines.get(y);
      if (line) line.push(it);
      else lines.set(y, [it]);
    }
    const ordered = [...lines.entries()].sort((a, b) => b[0] - a[0]);
    let top = Infinity;
    for (const [y, its] of ordered) {
      const cells = [...its].sort((a, b) => a.x - b.x);
      if (headerOf(cells.map((c) => c.str))) {
        starts = cells.map((c) => c.x);
        labels = cells.map((c) => c.str.trim());
        top = y;
        break;
      }
      if (!starts) titles.push([cells.map((c) => c.str).join(" ")]);
    }
    if (!starts) continue;
    const cols = starts;
    const colOf = (x: number) => {
      let k = 0;
      cols.forEach((s, i) => {
        if (x >= s - 6) k = i;
      });
      return k;
    };
    const body = items.filter((i) => i.y < top - 3);
    const dateCol = labels.findIndex((l) => classifyColumn(l) === "at");
    const anchors = body
      .filter((i) => colOf(i.x) === dateCol && /^\D{0,5}\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/.test(i.str.trim()))
      .map((i) => i.y)
      .sort((a, b) => b - a);
    if (!anchors.length) continue;
    cells -= anchors.length * cols.length;
    if (cells < 0) return [];
    const step = anchors.length > 1 ? Math.min(...anchors.slice(1).map((a, i) => anchors[i]! - a)) : 24;
    const grid = anchors.map(() => cols.map(() => [] as typeof items));
    for (const it of body) {
      let best = 0;
      anchors.forEach((a, i) => {
        if (Math.abs(a - it.y) < Math.abs(anchors[best]! - it.y)) best = i;
      });
      if (Math.abs(anchors[best]! - it.y) > step * 0.75) continue; // Pied de page, numéro.
      grid[best]![colOf(it.x)]!.push(it);
    }
    for (const row of grid)
      out.push(
        row.map((cell) =>
          cell
            .sort((a, b) => (Math.abs(a.y - b.y) <= 3 ? a.x - b.x : b.y - a.y))
            .map((c) => c.str.trim())
            .join(" "),
        ),
      );
  }
  return out.length ? [{ name: "", rows: [...titles, labels, ...out] }] : [];
}
