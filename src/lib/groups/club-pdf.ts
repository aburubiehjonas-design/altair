/**
 * Lecture de la fiche PDF d'un groupe du Club des restaurants (« Groupes du Club »).
 *
 * La fiche est un PDF texte (pas une image) : chaque mot y a une position. On reconstruit les lignes de la page, puis on
 * lit chaque bloc à partir de ses intitulés (« Nationalité : », tableau « Nbre Pax / Dont Free / Prix / Pers / Tva 10 % /
 * Tva 20 % », menu, « Divers 10 % / Divers 20 % », infos, mode de facturation). Mise en page relevée le 17/12/2026 sur une
 * fiche réelle (jamais versionnée : tarifs confidentiels) ; les tests utilisent une fiche fictive de même forme.
 * Si un bloc n'est pas trouvé, son champ reste vide (« Donnée manquante ») : rien n'est deviné.
 */
import { parseClubAmount, parseClubTime, type ClubGroup } from "@/lib/groups/club";

export interface SheetItem {
  s: string;
  x: number;
  y: number;
}
export interface SheetLine {
  y: number;
  items: { s: string; x: number }[];
  text: string;
}

/** Champs de la fiche recopiés dans ALTAIR (les autres viennent du planning du Club). */
export const SHEET_FIELDS = [
  "nationality",
  "menuTitle",
  "menu",
  "pricePerPax",
  "childPax",
  "childFreePax",
  "childPrice",
  "vat10PerPax",
  "vat20PerPax",
  "divers10",
  "divers20",
  "arrivals",
  "info",
  "billing",
] as const satisfies readonly (keyof ClubGroup)[];
export type ClubSheet = Partial<Pick<ClubGroup, (typeof SHEET_FIELDS)[number]>>;

/** Regroupe les mots en lignes (même hauteur à 2 points près), de haut en bas puis de gauche à droite. */
export function sheetLines(items: SheetItem[]): SheetLine[] {
  const sorted = items.filter((i) => i.s.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: SheetLine[] = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= 2) last.items.push({ s: it.s.trim(), x: it.x });
    else lines.push({ y: it.y, items: [{ s: it.s.trim(), x: it.x }], text: "" });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    l.text = l.items
      .map((i) => i.s)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return lines;
}

const has = (l: SheetLine, re: RegExp) => re.test(l.text);
const isAmount = (s: string) => parseClubAmount(s) !== null && /\d[.,]\d{2}/.test(s);
const int = (s: string | undefined) => (s && /^\d{1,4}$/.test(s) ? Number(s) : null);
/** Montant positif, ou null s'il vaut zéro (une case « 0.00 € » ne dit rien). */
const nonZero = (s: string | null) => (s === null || /^0+(\.0+)?$/.test(s) ? null : s);

/** Rattache chaque valeur à l'intitulé le plus proche à sa gauche (colonnes alignées). */
function byColumn(labels: { x: number; key: string }[], values: { s: string; x: number }[]) {
  const out = new Map<string, string>();
  for (const v of values) {
    let best: { x: number; key: string } | null = null;
    for (const l of labels) if (l.x <= v.x + 15 && (!best || l.x > best.x)) best = l;
    if (best && !out.has(best.key)) out.set(best.key, v.s);
  }
  return out;
}

/** Valeurs d'une ligne : « 35.50 € » et « 1 428,00 € » gardés entiers, le reste mot à mot. */
function cells(l: SheetLine) {
  const out: { s: string; x: number }[] = [];
  for (const i of l.items) {
    const prev = out[out.length - 1];
    if (prev && i.s === "€" && isAmount(`${prev.s} €`)) prev.s = `${prev.s} €`;
    else out.push({ ...i });
  }
  return out;
}

const ARRIVAL =
  /(\d{1,4})\s*PAX\b.*?ARRIV[ÉE]E?S?\s*(?:[ÀA]\s*)?(\d{1,2})\s*[H:]\s*(\d{2})?(?:.*?D[ÉE]PART\S*\s*(?:[ÀA]\s*)?(\d{1,2})\s*[H:]\s*(\d{2})?)?/i;

/** Arrivées échelonnées : « GRP 1 : 24 PAX ARRIVEE 11H45 DEPART 13H15 ». */
function arrivalsOf(lines: SheetLine[]): ClubGroup["arrivals"] {
  const out: ClubGroup["arrivals"] = [];
  const t = (h?: string, m?: string) => (h ? parseClubTime(`${h}H${m ?? "00"}`) : null);
  for (const l of lines) {
    const m = ARRIVAL.exec(l.text);
    if (m) out.push({ pax: Number(m[1]), arrival: t(m[2], m[3]), departure: t(m[4], m[5]) });
    if (out.length === 10) break;
  }
  return out;
}

/** Lit les lignes d'une fiche du Club. null si ce n'est pas une fiche reconnue (aucun tableau de tarif). */
export function parseClubSheet(lines: SheetLine[]): ClubSheet | null {
  const head = lines.findIndex((l) => (l.text.match(/Nbre Pax/gi) ?? []).length >= 1 && has(l, /Prix \/ Pers/i));
  if (head < 0) return null;
  const out: ClubSheet = {};

  // Nationalité et formule (au-dessus du tableau).
  const nat = lines.findIndex((l, i) => i < head && has(l, /^Nationalit/i));
  if (nat >= 0) {
    const v = lines[nat]!.text.replace(/^Nationalit[ée]\s*:?\s*/i, "").trim();
    if (v) out.nationality = v.slice(0, 80);
  }
  const titleLines = lines.slice(nat >= 0 ? nat + 1 : head - 1, head).map((l) => l.text);
  if (titleLines.length) out.menuTitle = titleLines.join(" ").slice(0, 300);

  // Tableau : adultes (personnes, gratuits, prix), parts TVA 10 / 20 %, enfants (personnes, gratuits, prix).
  const keys = ["pax", "free", "price", "vat10", "vat20", "childPax", "childFree", "childPrice"];
  const labelItems = lines[head]!.items.filter((i) => /^(Nbre Pax|Dont Free|Prix \/ Pers|Tva \d)/i.test(i.s));
  const labels = labelItems.map((l, i) => ({ x: l.x, key: keys[i] ?? `x${i}` }));
  const valuesLine = lines[head + 1];
  if (valuesLine) {
    const v = byColumn(labels, cells(valuesLine));
    const amt = (k: string) => parseClubAmount(v.get(k));
    out.pricePerPax = amt("price");
    out.vat10PerPax = nonZero(amt("vat10"));
    out.vat20PerPax = nonZero(amt("vat20"));
    out.childPax = int(v.get("childPax")) ?? 0;
    out.childFreePax = int(v.get("childFree")) ?? 0;
    out.childPrice = out.childPax > 0 ? amt("childPrice") : null;
  }

  // Menu : entre le tableau et le cadre « DIVERS ».
  const divers = lines.findIndex((l, i) => i > head && l.items.some((x) => /^DIVERS$/i.test(x.s)));
  const menuEnd = divers >= 0 ? divers : lines.length;
  const menu = lines
    .slice(head + 2, menuEnd)
    .map((l) => l.text)
    .filter((t) => t && !/^[°o.\-–—_* ]+$/.test(t) && !isAmount(t));
  if (menu.length) out.menu = menu.join("\n").slice(0, 4000);

  // Divers 10 % / 20 %.
  const dl = lines.findIndex((l, i) => i > head && has(l, /Divers 10/i));
  let afterDivers = dl;
  if (dl >= 0 && lines[dl + 1]) {
    const lab = lines[dl]!.items.filter((i) => /^Divers \d/i.test(i.s)).map((i) => ({
      x: i.x,
      key: /20/.test(i.s) ? "d20" : "d10",
    }));
    const v = byColumn(lab, cells(lines[dl + 1]!));
    out.divers10 = nonZero(parseClubAmount(v.get("d10")));
    out.divers20 = nonZero(parseClubAmount(v.get("d20")));
    afterDivers = dl + 1;
    if (lines[dl + 2] && has(lines[dl + 2]!, /^Total\s*:/i)) afterDivers = dl + 2;
  }

  // Infos : sous les divers, jusqu'au cadre « INFOS » ou à la synthèse.
  if (afterDivers >= 0) {
    const info: string[] = [];
    for (const l of lines.slice(afterDivers + 1)) {
      if (/^INFOS$/i.test(l.text) || has(l, /Synth[èe]se comptable|^TTC\b|FACTURE/i)) break;
      if (!ARRIVAL.test(l.text)) info.push(l.text);
    }
    if (info.length) out.info = info.join("\n").slice(0, 2000);
  }

  // Mode de facturation (en haut à droite : « FACTURE APRES PASSAGE », « PRÉPAIEMENT », …).
  for (const l of lines) {
    const b = l.items.find((i) => /^(FACTURE APR|PR[ÉE]PAIEMENT|PAIEMENT|R[ÈE]GLEMENT|ACOMPTE)/i.test(i.s));
    if (b) {
      out.billing = b.s.slice(0, 300);
      break;
    }
  }

  out.arrivals = arrivalsOf(lines);
  return out;
}

/** Lit une fiche PDF du Club (première page). null si le fichier n'est pas lisible ou pas une fiche du Club. */
export async function readClubSheet(bytes: Uint8Array): Promise<ClubSheet | null> {
  try {
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const page = await pdf.getPage(1);
      const c = await page.getTextContent();
      const items: SheetItem[] = [];
      for (const i of c.items as { str?: string; transform?: number[] }[]) {
        if (!i.str || !i.transform) continue;
        items.push({ s: i.str, x: Math.round(i.transform[4]!), y: Math.round(i.transform[5]!) });
      }
      return parseClubSheet(sheetLines(items));
    } finally {
      await pdf.destroy().catch(() => {});
    }
  } catch {
    return null;
  }
}
