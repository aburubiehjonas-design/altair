/**
 * Trames de contrats de l'avocat (v0.271) : CDI Word dont les zones à compléter sont écrites en rouge.
 * Les 21 trames du porteur sont intégrées (dossier `trames/cdi`) ; une trame déposée dans l'administration ALTAIR les remplace.
 * Ce module lit une trame (.docx), repère les zones rouges et les remplit avec la société (Mentions employeur),
 * le salarié (fiche) et son contrat. Il produit soit des blocs PDF (signature électronique), soit le Word rempli.
 * Une zone qu'ALTAIR ne sait pas remplir bloque la génération : jamais de contrat avec un trou ou une valeur inventée.
 * Fonctions pures, testées.
 */
import { deNom } from "@/lib/format/lieu";
import { balisesEntieres, contenuDe, remplacerBalises } from "@/lib/files/balises";
import { strFromU8, strToU8, zipSync } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { D, Money, formatEUR } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import type { Block } from "@/lib/documents/pdf";
import { HCR_POSITIONS } from "./hr";
import { frDate, legalWording, monthlyPay, type ContractData, type Employer, type Person } from "./documents";

const RED = "FF0000";
/** Durées hebdomadaires prévues par les trames (base 42 h, adaptables à 35 h et 39 h). */
export const TRAME_WEEKLY_HOURS = ["35", "39", "42"] as const;
/** Noms des trames qui diffèrent de la liste des postes ALTAIR. */
const ALIASES: Record<string, string> = { "chef hotesse": "Responsable hôtesse" };

export class TrameError extends DomainError {}

/* ── Lecture du Word ───────────────────────────────────────────────────── */

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Un passage de même mise en forme n'est jamais plus long : au-delà, fichier fabriqué (C13-031). */
const RUN_MAX = 20_000;
/** Paragraphes et passages d'un contrat au plus : une trame réelle en a quelques centaines (C13-180). */
const MAX_PARTS = 30_000;

export interface TrameRun {
  text: string;
  red: boolean;
  bold: boolean;
  color: string | null;
  size: number | null;
}
export interface TrameParagraph {
  runs: TrameRun[];
  list: boolean;
  align: "left" | "right" | "center";
  indent: boolean;
}

function runInfo(xml: string): TrameRun {
  const rPr = contenuDe(xml, "w:rPr") ?? "";
  const color = /<w:color w:val="([0-9A-Fa-f]{6}|auto)"/.exec(rPr)?.[1]?.toUpperCase() ?? null;
  const bold = /<w:b\/>|<w:b w:val="(true|1)"\/>/.test(rPr);
  const size = Number(/<w:sz w:val="(\d+)"/.exec(rPr)?.[1] ?? "") || null;
  let text = "";
  // Textes, tabulations et retours à la ligne, dans l'ordre : on lit jusqu'au prochain des trois.
  const signes = /<w:t(?=[\s>])|<w:tab\/>|<w:br\/>/g;
  for (let m = signes.exec(xml); m; m = signes.exec(xml)) {
    if (m[0] !== "<w:t") {
      text += m[0] === "<w:tab/>" ? "\t" : "\n";
      continue;
    }
    const debut = xml.indexOf(">", signes.lastIndex) + 1;
    const fin = debut ? xml.indexOf("</w:t>", debut) : -1;
    if (fin < 0) break;
    if (xml[debut - 2] === "/") continue; // texte vide « <w:t/> »
    text += decode(xml.slice(debut, fin));
    signes.lastIndex = fin;
  }
  if (text.length > RUN_MAX) throw new TrameError("Fichier Word illisible : un passage est anormalement long.");
  return { text, red: color === RED, bold, color, size };
}

export function paragraphs(documentXml: string): TrameParagraph[] {
  const body = remplacerBalises(documentXml, "w:sectPr", () => "");
  return balisesEntieres(body, "w:p").map((p) => {
    const pPr = contenuDe(p, "w:pPr") ?? "";
    const jc = /<w:jc w:val="(\w+)"/.exec(pPr)?.[1];
    return {
      runs: balisesEntieres(p, "w:r")
        .map(runInfo)
        .filter((r) => r.text),
      list: /<w:numPr>/.test(pPr),
      indent: /<w:ind w:left="\d+"/.test(pPr),
      align: jc === "center" ? "center" : jc === "right" ? "right" : "left",
    };
  });
}

const plain = (p: TrameParagraph) => p.runs.map((r) => r.text).join("");
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export interface ParsedTrame {
  /** Poste tel qu'écrit dans la trame (article 2). */
  trameTitle: string;
  /** Poste de la liste ALTAIR auquel la trame correspond. */
  position: string | null;
  /** Classification écrite dans la trame (« Employé – Niveau I – Échelon 2 »). */
  classification: string | null;
  /** Classification de la liste ALTAIR, si elle diffère de la trame. */
  classificationMismatch: string | null;
  baseHours: string | null;
  /** Zones rouges qu'ALTAIR ne sait pas remplir (la trame est alors refusée). */
  unknown: string[];
}

/** Parties d'un Word où le texte est écrit. */
const WRITTEN_PART = /^word\/(document|header\d*|footer\d*)\.xml$/;

/** Ouvre un .docx et rend son document principal (et en-têtes / pieds de page). */
function openDocx(bytes: Uint8Array): Record<string, Uint8Array> {
  let files: Record<string, Uint8Array>;
  try {
    // Audit cyber du 20/12/2026 (CX-06) : total décompressé plafonné (des centaines de parties de 5 Mo = des Go).
    let total = 0;
    files = openZip(bytes, {
      filter: (f) => {
        if (f.originalSize > 5_000_000) return false;
        total += f.originalSize;
        if (total > 40_000_000) throw new TrameError("Fichier Word trop volumineux une fois ouvert.");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof TrameError) throw e;
    throw new TrameError(
      "Fichier Word illisible : ouvrez-le dans Word, enregistrez-le en .docx, puis déposez-le à nouveau.",
    );
  }
  if (!files["word/document.xml"]) throw new TrameError("Ce fichier n'est pas un document Word (.docx).");
  let parts = 0;
  for (const [name, data] of Object.entries(files)) {
    if (!WRITTEN_PART.test(name)) continue;
    const xml = strFromU8(data);
    const open = /<w:(?:p|r|sectPr)\b/g;
    while (open.test(xml))
      if (++parts > MAX_PARTS) throw new TrameError("Fichier Word trop chargé pour une trame de contrat.");
  }
  return files;
}

const CLASSIF = /^(Employé|Agent de maîtrise) – Niveau ([IVX]+) – Échelon (\d)$/;
const label = (c: { category: string; level: string; step: string }) =>
  `${c.category === "agent_maitrise" ? "Agent de maîtrise" : "Employé"} – Niveau ${c.level} – Échelon ${c.step}`;

/** Analyse d'une trame déposée : poste, classification, durée de base, zones rouges inconnues. */
export function parseTrame(bytes: Uint8Array): ParsedTrame {
  const files = openDocx(bytes);
  const paras = paragraphs(strFromU8(files["word/document.xml"]!));
  let trameTitle = "",
    classification: string | null = null;
  for (const p of paras) {
    if (!/est embauchée? en qualité de/.test(plain(p))) continue;
    const i = p.runs.findIndex((r) => /en qualité de\s*$/.test(r.text));
    if (i >= 0 && p.runs[i + 1]?.red) {
      trameTitle = p.runs[i + 1]!.text.trim();
      classification =
        p.runs
          .slice(i + 2)
          .find((r) => r.red && CLASSIF.test(r.text.trim()))
          ?.text.trim() ?? null;
      break;
    }
  }
  if (!trameTitle)
    throw new TrameError("Poste introuvable dans la trame (article 2 : « embauché en qualité de … » en rouge).", {
      code: "introuvable",
    });
  const key = ALIASES[norm(trameTitle)] ?? trameTitle;
  const hcr = HCR_POSITIONS.find((x) => norm(x.label) === norm(key)) ?? null;
  const text = paras.map(plain).join("\n");
  const baseHours = /fixée à (\d{2}) heures/.exec(text)?.[1] ?? null;
  const unknown = new Set<string>();
  const probe = fillContext(
    SAMPLE_EMPLOYER,
    SAMPLE_PERSON,
    { ...SAMPLE_CONTRACT, position: hcr?.label ?? trameTitle },
    trameTitle,
    "2026-01-01",
  );
  for (const p of paras) fillParagraph(p, probe);
  for (const u of probe.unknown) unknown.add(u);
  const expected = hcr ? label(hcr) : null;
  return {
    trameTitle,
    position: hcr?.label ?? null,
    classification,
    classificationMismatch: expected && classification && expected !== classification ? expected : null,
    baseHours,
    unknown: [...unknown],
  };
}

/* ── Remplissage ───────────────────────────────────────────────────────── */

interface FillContext {
  em: Employer;
  p: Person;
  c: ContractData;
  trameTitle: string;
  today: string;
  hours: string;
  monthHours: string;
  gross: string | null;
  missing: Set<string>;
  unknown: Set<string>;
}

const hoursTxt = (v: D) => v.toDecimalPlaces(2).toString().replace(".", ",");
const rcsNumber = (em: Employer) => em.siren ?? (em.siret ? em.siret.slice(0, 9) : null);

function fillContext(em: Employer, p: Person, c: ContractData, trameTitle: string, today: string): FillContext {
  const { hours, gross } = monthlyPay(c);
  const weekly = c.weeklyHours ? new D(c.weeklyHours) : null;
  return {
    em,
    p,
    c,
    trameTitle,
    today,
    hours: weekly ? hoursTxt(weekly) : "",
    monthHours: hours ? hoursTxt(hours) : "",
    gross: gross ? formatEUR(Money.of(gross.toFixed(2))) : null,
    missing: new Set(),
    unknown: new Set(),
  };
}

/** Valeur d'une zone entre crochets ; null = information absente (ajoutée aux manquants). */
function bracket(key: string, ctx: FillContext, paraText: string): string | null {
  const { em, p, c } = ctx;
  const need = (v: string | null | undefined, what: string) => {
    if (v && v.trim()) return v.trim();
    ctx.missing.add(what);
    return null;
  };
  switch (norm(key)) {
    case "ville":
      return need(em.city, "Ville de l'établissement (Réglages › Mes restaurants)");
    case "date":
      return frDate(ctx.today);
    case "raison sociale":
      return need(em.companyName, "Raison sociale de la société");
    case "enseigne":
      return need(em.establishmentName, "Nom de l'établissement");
    case "n° rcs / siren":
      return need(rcsNumber(em), "SIREN de la société ou SIRET de l'établissement");
    case "nom prenom du gerant":
      return need(em.representativeName, "Nom du représentant de l'employeur (Réglages › Mes restaurants)");
    case "n° d'immatriculation urssaf":
      return need(em.urssafNumber, "Numéro de cotisant URSSAF (Réglages › Mes restaurants)");
    case "date de naissance":
      return need(p.birthDate ? frDate(p.birthDate) : null, "Date de naissance du salarié");
    case "lieu de naissance":
      return need(p.birthPlace, "Lieu de naissance du salarié");
    case "pays":
      return need(p.birthCountry, "Pays de naissance du salarié");
    case "nationalite":
      return need(p.nationality, "Nationalité du salarié");
    case "n° de securite sociale":
      return need(p.socialSecurity, "Numéro de sécurité sociale du salarié (droit « données sensibles » requis)");
    case "date d'entree":
      return need(c.startDate ? frDate(c.startDate) : null, "Date d'entrée du contrat");
    case "adresse, code postal, ville":
      if (/^\s*Adresse\s*:/.test(paraText)) return need(p.address, "Adresse du salarié");
      if (/exerce ses fonctions/.test(paraText)) {
        const a = need(em.address, "Adresse de l'établissement");
        return a ? `au sein de l'établissement ${em.establishmentName}, ${a}` : null;
      }
      return need(em.address, "Adresse de l'établissement");
    default:
      ctx.unknown.add(`[${key}]`);
      return null;
  }
}

const displayName = (p: Person) => `${p.lastName.toUpperCase()} ${p.firstName}`.trim();
const caseLike = (model: string, v: string) =>
  model === model.toUpperCase() && model !== model.toLowerCase() ? v.toUpperCase() : v;

/** Texte rouge (zone à compléter) → texte définitif. */
function fillRed(text: string, ctx: FillContext, paraText: string): string {
  const lead = /^\s*/.exec(text)![0],
    trail = text.slice(text.trimEnd().length);
  const t = text.trim();
  if (!t) return text;
  const out = (v: string | null) => `${lead}${v ?? "…"}${trail}`;
  if (t === "NOM Prénom") return out(displayName(ctx.p));
  if (t === "NOM") return out(ctx.p.lastName.toUpperCase());
  if (t === "Prénom") return out(ctx.p.firstName);
  if (t === "à définir") {
    if (!ctx.gross) ctx.missing.add("Rémunération du contrat");
    return out(ctx.gross);
  }
  if (/^URSSAF \[[^\]]*\]$/.test(t)) {
    const u = ctx.em.urssaf?.trim();
    if (!u) {
      ctx.missing.add("URSSAF de rattachement (Réglages › Mes restaurants)");
      return out(null);
    }
    return out(/^urssaf/i.test(u) ? u : `URSSAF ${u}`);
  }
  if (CLASSIF.test(t)) {
    const c = ctx.c;
    if (!c.level || !c.step) {
      ctx.missing.add("Niveau et échelon du contrat");
      return out(null);
    }
    return out(label({ category: c.category, level: c.level, step: c.step }));
  }
  if (norm(t) === norm(ctx.trameTitle)) return out(caseLike(t, ctx.c.position));
  if (/\[[^\][]+\]/.test(t))
    return `${lead}${t.replace(/\[([^\][]+)\]/g, (_, k: string) => bracket(k, ctx, paraText) ?? "…")}${trail}`;
  ctx.unknown.add(t);
  return out(null);
}

/** Texte noir : durée du contrat, représentant, logiciel, intitulé du poste dans les titres. */
function fillBlack(text: string, ctx: FillContext): string {
  let s = text.replace(/NOM Prénom/g, displayName(ctx.p)).replace(/\bCombo\b/g, "ALTAIR");
  // « standards de service JBG » (nom du groupe du porteur) : l'enseigne de l'établissement du contrat.
  if (ctx.em.establishmentName) s = s.replace(/\bJBG\b/g, ctx.em.establishmentName);
  if (ctx.em.representativeTitle) s = s.replace(/co-gérant/g, ctx.em.representativeTitle.toLowerCase());
  if (ctx.em.rcsCity) s = s.replace(/RCS PARIS/g, `RCS ${ctx.em.rcsCity.toUpperCase()}`);
  if (ctx.hours) s = s.replace(/\b42 heures/g, `${ctx.hours} heures`);
  if (ctx.monthHours) s = s.replace(/\b182 heures/g, `${ctx.monthHours} heures`);
  if (ctx.hours === "35") s = s.replace(/, majorations pour heures supplémentaires incluses,/g, ",");
  if (norm(ctx.trameTitle) !== norm(ctx.c.position)) {
    const re = new RegExp(ctx.trameTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    s = s.replace(re, (m) => caseLike(m, ctx.c.position));
  }
  return s;
}

/** À 35 h, pas d'heures supplémentaires dans le salaire de base : le paragraphe qui les inclut disparaît. */
const dropAt35 = (text: string, ctx: FillContext) =>
  ctx.hours === "35" && /^Ce salaire brut inclut (les|la) majorations?\b/.test(text.trim());

function fillParagraph(p: TrameParagraph, ctx: FillContext): string[] {
  const parts = fillRuns(p, ctx);
  // Rédaction conforme (legalWording) : un paragraphe réécrit va entier dans le premier run, les suivants sont vidés.
  const joined = parts.join("");
  const fixed = legalWording(joined, ctx.em);
  return fixed === joined ? parts : parts.map((_, i) => (i === 0 ? fixed : ""));
}

function fillRuns(p: TrameParagraph, ctx: FillContext): string[] {
  const paraText = plain(p);
  const parts = p.runs.map((r, i) => {
    if (r.red) return fillRed(r.text, ctx, paraText);
    // « représentée par Monsieur [gérant] » : civilité du représentant.
    if (
      /Monsieur\s*$/.test(r.text) &&
      p.runs[i + 1]?.red &&
      /gérant/.test(p.runs[i + 1]!.text) &&
      ctx.em.representativeCivility === "Madame"
    )
      return fillBlack(r.text.replace(/Monsieur(\s*)$/, "Madame$1"), ctx);
    return fillBlack(r.text, ctx);
  });
  // « en qualité de » suivi du poste rempli : « d'Assistant manager », comme dans les contrats écrits par ALTAIR.
  return parts.map((t, i) =>
    p.runs[i + 1]?.red && /(^|\s)de\s$/.test(t) && deNom(parts[i + 1]!).startsWith("d'")
      ? t.replace(/de\s$/, paraText.includes("’") ? "d’" : "d'")
      : t,
  );
}

export interface TrameFillInput {
  employer: Employer;
  person: Person;
  contract: ContractData;
  today: string;
  trameTitle: string;
}

function contextFor(input: TrameFillInput) {
  const c = input.contract;
  if (!c.weeklyHours || !TRAME_WEEKLY_HOURS.some((h) => new D(h).eq(new D(c.weeklyHours!))))
    throw new TrameError("La trame de l'avocat est prévue pour 35, 39 ou 42 heures par semaine.");
  return fillContext(input.employer, input.person, c, input.trameTitle, input.today);
}
function assertComplete(ctx: FillContext) {
  if (ctx.unknown.size)
    throw new TrameError(`Zone de la trame que ALTAIR ne sait pas remplir : ${[...ctx.unknown].join(" ; ")}.`);
  if (ctx.missing.size) throw new TrameError(`Informations manquantes : ${[...ctx.missing].join(" ; ")}.`);
}

/** Informations manquantes pour remplir une trame (affichées sur la fiche avant de générer). */
export function trameMissing(bytes: Uint8Array, input: TrameFillInput): string[] {
  try {
    const ctx = contextFor(input);
    for (const p of paragraphs(strFromU8(openDocx(bytes)["word/document.xml"]!))) fillParagraph(p, ctx);
    return [...ctx.unknown].map((u) => `Zone inconnue de la trame : ${u}`).concat([...ctx.missing]);
  } catch (e) {
    if (e instanceof TrameError) return [e.message];
    throw e;
  }
}

/** Blocs PDF du contrat rempli (même texte que la trame, mise en page ALTAIR, signatures électroniques). */
export function trameBlocks(bytes: Uint8Array, input: TrameFillInput): Block[] {
  const ctx = contextFor(input);
  const paras = paragraphs(strFromU8(openDocx(bytes)["word/document.xml"]!));
  const blocks: Block[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push({ kind: "list", items: list });
      list = [];
    }
  };
  let sigLeft: string[] | null = null,
    sigRight: string[] | null = null;
  const after: string[] = [];
  let titled = 0;
  for (const p of paras) {
    const parts = fillParagraph(p, ctx);
    const text = parts.join("").replace(/\s+/g, " ").trim();
    if (!text || dropAt35(text, ctx)) continue;
    // Bloc final des signatures : deux colonnes « Pour la Société » / « Le Salarié ».
    if (text === "Pour la Société") {
      flush();
      sigLeft = [text];
      continue;
    }
    if (sigLeft && !sigRight && /^(Le Salarié|La Salariée)$/.test(text)) {
      sigRight = [text];
      continue;
    }
    if (sigLeft) {
      if (/^Signature\s*:?$/.test(text)) continue;
      if (/^En signant électroniquement/.test(text)) {
        after.push(text);
        continue;
      }
      (sigRight ?? sigLeft).push(text);
      continue;
    }
    const allBold = p.runs.every((r) => r.bold || !r.text.trim());
    if (titled === 0 && /^CONTRAT DE TRAVAIL/i.test(text)) {
      blocks.push({ kind: "title", text });
      titled = 1;
      continue;
    }
    if (titled === 1 && /^CDI\b/.test(text)) {
      blocks.push({ kind: "subtitle", text });
      titled = 2;
      continue;
    }
    if (p.list || (p.indent && /^[–-]\s/.test(text))) {
      list.push(text.replace(/^[–-]\s+/, ""));
      continue;
    }
    flush();
    if (allBold && /\p{L}/u.test(text) && text === text.toUpperCase()) blocks.push({ kind: "heading", text });
    else
      blocks.push({
        kind: "para",
        text,
        ...(allBold ? { bold: true } : {}),
        ...(p.align !== "left" ? { align: p.align } : {}),
      });
  }
  flush();
  if (sigLeft) {
    // Le salarié signe sous son nom : « NOM » et « Prénom » sur deux lignes dans certaines trames.
    const right = (sigRight ?? ["Le Salarié"]).reduce<string[]>((acc, l) => {
      const last = acc[acc.length - 1];
      if (last && last === input.person.lastName.toUpperCase() && l === input.person.firstName)
        acc[acc.length - 1] = `${last} ${l}`;
      else acc.push(l);
      return acc;
    }, []);
    blocks.push({ kind: "space", size: 12 }, { kind: "signatures", left: sigLeft, right });
  }
  for (const t of after) blocks.push({ kind: "para", text: t, size: 8 });
  assertComplete(ctx);
  return blocks;
}

/** Word rempli : la trame d'origine, zones rouges remplacées et repassées en noir. */
export function trameDocx(bytes: Uint8Array, input: TrameFillInput): Uint8Array {
  const ctx = contextFor(input);
  const files = openDocx(bytes);
  const out: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) {
    if (!WRITTEN_PART.test(name)) {
      out[name] = data;
      continue;
    }
    const xml = remplacerBalises(strFromU8(data), "w:p", (pXml) => {
      const pPr = contenuDe(pXml, "w:pPr") ?? "";
      const para: TrameParagraph = {
        runs: balisesEntieres(pXml, "w:r")
          .map(runInfo)
          .filter((r) => r.text),
        list: /<w:numPr>/.test(pPr),
        indent: false,
        align: "left",
      };
      if (dropAt35(plain(para), ctx)) return "";
      const filled = fillParagraph(para, ctx);
      let k = 0;
      return remplacerBalises(pXml, "w:r", (rXml) => {
        const info = runInfo(rXml);
        if (!info.text) return rXml;
        const value = filled[k++] ?? info.text;
        let first = true;
        // Le texte rempli va dans le premier <w:t> du run ; les suivants sont vidés.
        let r = remplacerBalises(rXml, "w:t", (_brut, open, close) => {
          if (!first) return `${open}${close}`;
          first = false;
          return `${open.includes("xml:space") ? open : open.replace("<w:t", '<w:t xml:space="preserve"')}${encode(value)}${close}`;
        });
        if (info.red)
          r = r
            .replace(`<w:color w:val="${RED}"/>`, '<w:color w:val="000000"/>')
            .replace(`<w:color w:val="${RED.toLowerCase()}"/>`, '<w:color w:val="000000"/>');
        return r;
      });
    });
    out[name] = strToU8(xml);
  }
  assertComplete(ctx);
  return zipSync(out, { level: 6 });
}

/* ── Données fictives pour contrôler une trame au dépôt ───────────────── */

const SAMPLE_EMPLOYER: Employer = {
  companyName: "Société",
  legalForm: null,
  siren: "000000000",
  siret: null,
  apeCode: null,
  establishmentName: "Établissement",
  address: "Adresse",
  city: "Ville",
  representativeName: "Représentant",
  representativeTitle: null,
  representativeCivility: null,
  rcsCity: null,
  urssafNumber: "0",
  mobilityArea: null,
  urssaf: "URSSAF",
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const SAMPLE_PERSON: Person = {
  gender: null,
  firstName: "Prénom",
  lastName: "Nom",
  birthName: "Nom",
  birthDate: "2000-01-01",
  birthPlace: "Ville",
  birthCountry: "Pays",
  nationality: "Nationalité",
  address: "Adresse",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: "0",
};
const SAMPLE_CONTRACT = {
  kind: "cdi",
  startDate: "2026-01-01",
  endDate: null,
  position: "",
  weeklyHours: "42",
  hourlyRateGross: null,
  monthlyGross: "2000",
  category: "employe",
  level: "I",
  step: "1",
} as unknown as ContractData;
