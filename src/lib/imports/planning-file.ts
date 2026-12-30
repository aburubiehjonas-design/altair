/**
 * Planning tenu dans Excel ou exporté d'un autre logiciel (tour 253), sans format imposé. Deux formes se lisent :
 * - la grille : une ligne par salarié, une colonne par jour (« Lundi », « lun. 04/01 », « 04/01/2027 »), les horaires dans les
 *   cases (« 10h-15h / 18h30-23h ») ;
 * - la liste : une ligne par service, avec les colonnes Salarié, Date, Début, Fin (et Pause).
 * Un repos ou un congé n'est jamais un horaire : il est rendu à part. Rien n'est deviné : une case illisible est rendue telle
 * quelle, pour être dite.
 */
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDays, mondayOf } from "@/lib/team/planning";
import { PriceListError, readTable, readXlsxSheets } from "./price-list";
import { nameKey } from "./setup-files";

export const MAX_PLANNING_ROWS = 2000;
export class PlanningFileError extends Error {}

export type FileShift = { ligne: string; nom: string; date: string; start: string; end: string; breakMinutes: number };
export type FileOther = { ligne: string; nom: string; date: string | null; texte: string };
export type PlanningFile = {
  shifts: FileShift[];
  /** Congés, arrêts et autres absences écrits dans le fichier (le repos n'y est pas). */
  absences: FileOther[];
  /** Cases ou lignes remplies qu'ALTAIR ne sait pas lire. */
  illisibles: FileOther[];
  repos: number;
};

const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MOIS = [
  ["janvier", "janv", "jan"],
  ["fevrier", "fevr", "fev"],
  ["mars"],
  ["avril", "avr"],
  ["mai"],
  ["juin"],
  ["juillet", "juil"],
  ["aout"],
  ["septembre", "sept", "sep"],
  ["octobre", "oct"],
  ["novembre", "nov"],
  ["decembre", "dec"],
];
/** « Lundi midi », « Lundi soir » : le même jour sur deux colonnes. */
const MOMENTS = new Set(["matin", "midi", "soir", "nuit", "dejeuner", "diner"]);
const deux = (n: number | string) => String(n).padStart(2, "0");

/** Jour écrit dans une case (année absente : la date la plus proche de la semaine choisie). Null : ce n'est pas un jour. */
export function jourDe(raw: string, monday: string): string | null {
  // Date et heure des exports de logiciels : « 04/01/2027 00:00:00 ».
  const v = raw.trim().replace(/^(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})[ T]\d{1,2}:\d{2}(?::\d{2})?$/, "$1");
  if (!v || v.length > 40) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/.exec(v);
  if (iso) return valide(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const n = nameKey(v.replace(/[.,]/g, " ")).replace(/\s+/g, " ").trim();
  const mots = n.split(/[^a-z]+/).filter((m) => m && !MOMENTS.has(m));
  const semaine = JOURS.findIndex((j) => mots.some((m) => m.length >= 2 && (m === j || m === j.slice(0, 3))));
  const chiffres = /(?:^|\D)(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?!\d)/.exec(v);
  if (chiffres && (semaine >= 0 || /^[\d\s/.-]+$/.test(v)))
    return datee(Number(chiffres[1]), Number(chiffres[2]), chiffres[3], monday);
  const mois = MOIS.findIndex((noms) => mots.some((m) => noms.includes(m)));
  const jour = /(?:^|[^\d])(\d{1,2})(?!\d)/.exec(v);
  if (mois >= 0 && jour) return datee(Number(jour[1]), mois + 1, /\b(\d{4})\b/.exec(v)?.[1], monday);
  if (semaine < 0) return null;
  // « Lundi » seul, ou « Lun 4 » : le jour de la semaine choisie, si le quantième écrit ne dit pas le contraire.
  const d = addDays(monday, semaine);
  if (jour) return Number(d.slice(8)) === Number(jour[1]) ? d : null;
  return mots.length === 1 ? d : null;
}
const valide = (d: string) => (isCalendarDay(d) ? d : null);
function datee(j: number, m: number, an: string | undefined, monday: string): string | null {
  if (an) return valide(`${an.length === 2 ? `20${an}` : an}-${deux(m)}-${deux(j)}`);
  const y = Number(monday.slice(0, 4));
  const loin = (d: string) => Math.abs(Date.parse(d) - Date.parse(monday));
  return (
    [y - 1, y, y + 1]
      .map((a) => valide(`${a}-${deux(m)}-${deux(j)}`))
      .filter((d): d is string => !!d)
      .sort((a, b) => loin(a) - loin(b))[0] ?? null
  );
}

/** Heure seule : « 10h », « 10h30 », « 10:30 », « 10.30 », « 24h » (minuit). */
export function heureDe(raw: string): string | null {
  const m = /^(\d{1,2})(?:\s*(?:h|:|\.)\s*(\d{2})?)?(?::\d{2})?$/i.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]),
    min = Number(m[2] ?? 0);
  if (h > 24 || min > 59 || (h === 24 && min)) return null;
  return `${deux(h === 24 ? 0 : h)}:${deux(min)}`;
}

/**
 * Une heure dans une case. Les minutes sont collées à « h », « : » ou « . » : dans « 10h-15h 18-23 », 18 n'est pas les minutes
 * de 15 h. « 10 h 30 », écrit avec les deux espaces, se lit aussi, sauf si la suite montre une autre heure ou une durée.
 */
const COLLEE = String.raw`\d{1,2}(?:[h:.]\d{2}(?!\d)|\s?h(?![a-z\d]))?`;
const DEBUT = String.raw`\d{1,2} h \d{2}(?!\d|\s*(?:h|min|mn|m\b|'))|${COLLEE}`;
const FIN = String.raw`\d{1,2} h \d{2}(?!\d|\s*(?:h|min|mn|m\b|'|-|/|>|à|a\b))|${COLLEE}`;
const PLAGE = new RegExp(
  String.raw`(?<![\d:.,])(${DEBUT})\s*(?:-|/|>|à|\ba\b|\n)\s*(${FIN})(?![\d:']|\.\d|\s?h(?![a-z])|\s*(?:min|mn)\b)`,
  "gi",
);
const DUREE = String.raw`(\d)\s?[h:]\s?(\d{2})?(?!\d)|(\d{1,3})\s*(?:min(?:utes?)?\b|mn\b|m\b|')?(?![\d:h])`;
/** « pause 30 », « P30 », « (p. 1h) » ; « 30 min », « dont 1h de pause » ; durée seule entre parenthèses ou après « = ». */
const PAUSES = [
  new RegExp(String.raw`\bp(?:auses?)?(?![a-z])\.?\s*(?:de\s+)?[:=]?\s*(?:${DUREE})`, "i"),
  new RegExp(String.raw`(?:${DUREE})\s*(?:de\s+|d')?pause\b`, "i"),
  /()()(?<![\d:.,])(\d{1,3})\s*(?:min(?:utes?)?\b|mn\b|')/i,
];
const ENTRE_PARENTHESES = /(?:\(\s*=?|=)\s*(\d{1,2})\s?[h:]\s?(\d{2})?\s*\)?/i;
/** « Terrasse 2 », « poste 3 » : un numéro d'endroit, pas une heure. */
const ENDROIT =
  /\b(?:terrasse|salle|poste|equipe|équipe|bar|zone|rang|caisse|cuisine|station)\s*\d(?!\d|\s*(?:h|:|\.\d|min|mn|'))/gi;
/** « 2-3 couverts » : un nombre de choses, pas un horaire. */
const COMPTE =
  /^\s*(?:couverts?|cvts?|pers(?:onnes?)?|pax|tables?|clients?|places?|serveu(?:r|se)s?|extras?|equipiers?|équipiers?|jours?|semaines?|mois|fois)\b/i;
const minutesDe = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));

const dansLeService = (s: { start: string; end: string }, heure: string) =>
  s.start < s.end ? heure >= s.start && heure < s.end : heure >= s.start || heure < s.end;

/** Horaires d'une case. Null : la case n'en contient pas, ou un morceau ressemble à une heure ou à une durée sans se lire. */
export function horairesDe(raw: string): { start: string; end: string; breakMinutes: number }[] | null {
  const v = raw
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[–—→]/g, "-")
    .replace(/’/g, "'")
    .replace(/\r/g, "")
    // Vraie heure d'Excel : « 10:00:00 ».
    .replace(/(\d{1,2}:\d{2}):\d{2}(?!\d)/g, "$1");
  const trouves = [...v.matchAll(PLAGE)];
  if (!trouves.length) return null;
  const out: { start: string; end: string; breakMinutes: number }[] = [];
  let reste = v.slice(0, trouves[0]!.index);
  for (const [i, m] of trouves.entries()) {
    const start = heureDe(m[1]!),
      end = heureDe(m[2]!);
    const nue = /^\d+$/.test(m[1]!) && /^\d+$/.test(m[2]!);
    // « 04/01 » est une date, « 10h/15h » un horaire.
    if (!start || !end || start === end || (nue && m[0].includes("/"))) return null;
    // « 9h-17h (12h-13h) » : une plage dans l'autre est une pause écrite en heures, pas un second service.
    const avant = out.at(-1);
    if (avant && dansLeService(avant, start)) return null;
    let suite = v.slice(m.index + m[0].length, trouves[i + 1]?.index ?? v.length);
    if (nue && COMPTE.test(suite)) return null;
    let breakMinutes = 0;
    const pause = PAUSES.map((r) => r.exec(suite)).find(Boolean);
    if (pause) {
      const g = pause.slice(1).filter(Boolean) as string[];
      breakMinutes = pause[1] || pause[4] ? Number(g[0]) * 60 + Number(g[1] ?? 0) : Number(g[0]);
      suite = suite.replace(pause[0], " ");
    }
    // « (8h) » est le total du service, « (1h) » ou « (0h30) » sa pause.
    const seule = ENTRE_PARENTHESES.exec(suite);
    if (seule) {
      const n = Number(seule[1]) * 60 + Number(seule[2] ?? 0);
      const service = (minutesDe(end) - minutesDe(start) + 1440) % 1440;
      if (seule[0].startsWith("(") && n < service / 2) {
        if (breakMinutes && breakMinutes !== n) return null;
        breakMinutes = n;
      }
      suite = suite.replace(seule[0], " ");
    }
    if (breakMinutes > 240) return null;
    out.push({ start, end, breakMinutes });
    reste += ` ${suite}`;
  }
  // Un nombre resté seul (« 10h-15h 18h ») : le service serait coupé en silence. « Pause » sans durée : elle serait perdue.
  reste = reste.replace(ENDROIT, " ").replace(/\bsans pause\b/gi, " ");
  return /\d|\bpause\b/i.test(reste) ? null : out;
}

const REPOS = /^(?:r|rh|off|repos|repos hebdo(?:madaire)?|x|0|non travaille|ferme|fermeture)$/;
const ABSENCE =
  /^(?:cp|conges?|conges? payes?|vacances|rtt|recup(?:eration)?|rc|am|mal|maladie|arret(?: maladie)?|at|absent|absence|abs|css|sans solde|formation|ecole|cfa|ferie|jf|indispo(?:nible)?|maternite|paternite)\b/;
/** Sans accents, ni casse, ni ponctuation. */
const texteNu = (s: string) => nameKey(s).replace(/\s+/g, " ");

type Sortie = PlanningFile;
function lireCase(out: Sortie, ligne: string, nom: string, date: string, raw: string): void {
  const v = raw.trim();
  const nu = texteNu(v);
  if (!nu) return;
  const h = horairesDe(v);
  if (h) out.shifts.push(...h.map((x) => ({ ligne, nom, date, ...x })));
  else if (REPOS.test(nu)) out.repos++;
  else if (ABSENCE.test(nu)) out.absences.push({ ligne, nom, date, texte: v.slice(0, 60) });
  else out.illisibles.push({ ligne, nom, date, texte: v.slice(0, 60) });
}

const COLONNES = {
  prenom: ["prenom", "first name", "firstname"],
  nom: ["nom", "nom de famille", "last name", "lastname"],
  complet: [
    "salarie",
    "employe",
    "collaborateur",
    "nom complet",
    "nom prenom",
    "nom et prenom",
    "prenom nom",
    "nom du salarie",
    "personne",
    "equipier",
  ],
  date: ["date", "jour", "date du shift", "date de debut", "day"],
  debut: ["debut", "heure de debut", "heure debut", "arrivee", "de", "start", "debut prevu", "heure d arrivee"],
  fin: ["fin", "heure de fin", "heure fin", "depart", "a", "end", "fin prevue", "heure de depart"],
  pause: ["pause", "duree pause", "pause min", "pause minutes", "pause en minutes", "temps de pause", "break"],
} as const;
type Colonne = keyof typeof COLONNES;

function colonnesDeListe(row: string[]): Partial<Record<Colonne, number>> | null {
  const head = row.map(texteNu);
  const c: Partial<Record<Colonne, number>> = {};
  for (const k of Object.keys(COLONNES) as Colonne[]) {
    const i = head.findIndex((h) => (COLONNES[k] as readonly string[]).includes(h));
    if (i >= 0) c[k] = i;
  }
  const qui = c.complet !== undefined || c.nom !== undefined || c.prenom !== undefined;
  return qui && c.date !== undefined && c.debut !== undefined && c.fin !== undefined ? c : null;
}

/** Pause d'une colonne : « 30 », « 30 min », « 0:30 », « 0h30 », « 1h ». Null : illisible. */
function pauseDe(raw: string): number | null {
  const v = raw.trim();
  if (!v) return 0;
  const min = /^(\d{1,3})\s*(?:min|mn|')?$/i.exec(v);
  if (min) return Number(min[1]) <= 240 ? Number(min[1]) : null;
  const h = heureDe(v);
  const n = h ? Number(h.slice(0, 2)) * 60 + Number(h.slice(3)) : null;
  return n !== null && n <= 240 ? n : null;
}

function lireListe(
  out: Sortie,
  rows: string[][],
  de: number,
  c: Partial<Record<Colonne, number>>,
  monday: string,
  feuille: string,
) {
  for (let i = de; i < rows.length; i++) {
    const row = rows[i]!;
    const at = (k: Colonne) => (c[k] === undefined ? "" : String(row[c[k]!] ?? "").trim());
    const nom = at("complet") || [at("prenom"), at("nom")].filter(Boolean).join(" ");
    if (!nom && !at("debut")) continue;
    const ligne = `${feuille}ligne ${i + 1}`;
    const date = jourDe(at("date"), monday);
    const start = heureDe(at("debut").replace(/^.*\d[T ](?=\d{1,2}:)/, "")),
      end = heureDe(at("fin").replace(/^.*\d[T ](?=\d{1,2}:)/, ""));
    const breakMinutes = pauseDe(at("pause"));
    if (!nom || !date || !start || !end || start === end || breakMinutes === null) {
      // Ligne de congé ou de repos sans heures : rien à lire.
      const texte = [at("date"), at("debut"), at("fin"), at("pause")].filter(Boolean).join(" · ");
      if (at("debut") || at("fin")) out.illisibles.push({ ligne, nom, date, texte: texte.slice(0, 60) });
      continue;
    }
    out.shifts.push({ ligne, nom, date, start, end, breakMinutes });
  }
}

type Jours = { col: number; date: string }[];
const TOTAL = /^(?:sous total|total|totaux|cumul|effectif|nombre|nb)\b/;
/** Ligne d'en-tête : au moins deux jours différents, dans l'ordre (une semaine de restaurant peut n'avoir que cinq jours). */
function joursEnTete(row: string[], monday: string): Jours | null {
  const jours = row.flatMap((v, col) => {
    const date = jourDe(String(v ?? ""), monday);
    return date ? [{ col, date }] : [];
  });
  const uniques = new Set(jours.map((j) => j.date));
  return uniques.size >= 2 && jours.every((j, i) => !i || j.date >= jours[i - 1]!.date) ? jours : null;
}

function lireGrille(out: Sortie, rows: string[][], monday: string, feuille: string): boolean {
  let jours: Jours | null = null;
  let nom = "";
  let lu = false;
  let semaine = monday;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!.map((v) => String(v ?? ""));
    // « Semaine du 11/01/2027 » au-dessus d'une grille aux jours sans date.
    const titre = /semaine\s+du\s+(.{4,25}?)(?:\s+au\b|$)/i.exec(row.join(" ").trim());
    const du = titre && jourDe(titre[1]!, monday);
    if (du) semaine = mondayOf(du);
    const entete = joursEnTete(row, semaine);
    if (entete) {
      // « Lundi | Mardi » puis « 04/01 | 05/01 » juste dessous : la ligne des dates gagne.
      jours = entete;
      nom = "";
      lu = true;
      continue;
    }
    if (!jours) continue;
    const premiere = jours[0]!.col;
    const ici = row
      .slice(0, premiere)
      .map((v) => v.trim())
      .filter((v) => /\p{L}{2,}/u.test(v))
      .join(" ");
    if (ici) nom = ici;
    // Bas de tableau : des heures cumulées, pas des horaires. Une ligne sans nom juste dessous n'est à personne.
    if (TOTAL.test(texteNu(ici))) {
      nom = "";
      continue;
    }
    const pas = Math.min(
      ...jours
        .slice(1)
        .map((j, k) => j.col - jours![k]!.col)
        .filter((n) => n > 0),
      4,
    );
    for (const [k, j] of jours.entries()) {
      // Jour écrit sur deux colonnes (midi, soir) : la colonne sans titre appartient au jour de gauche.
      const fin = Math.min(jours[k + 1]?.col ?? j.col + pas, j.col + pas);
      const cases = row.slice(j.col, fin).filter((v) => v.trim());
      // « Début | Fin » en deux colonnes : deux heures seules forment un horaire.
      const morceaux = cases.length === 2 && cases.every((v) => heureDe(v)) ? [`${cases[0]}-${cases[1]}`] : cases;
      for (const v of morceaux) {
        if (nom) lireCase(out, `${feuille}ligne ${i + 1}`, nom, j.date, v);
        else if (horairesDe(v))
          out.illisibles.push({
            ligne: `${feuille}ligne ${i + 1}`,
            nom: "",
            date: j.date,
            texte: v.trim().slice(0, 60),
          });
      }
    }
  }
  return lu;
}

export function parsePlanningFile(fileName: string, bytes: Uint8Array, monday: string): PlanningFile {
  let feuilles: { name: string; rows: string[][] }[];
  try {
    feuilles = /\.xlsx$/i.test(fileName)
      ? readXlsxSheets(bytes, { typed: true, maxRows: MAX_PLANNING_ROWS }).filter((s) => !s.hidden)
      : [{ name: "", rows: readTable(fileName, bytes) }];
  } catch (e) {
    throw new PlanningFileError(e instanceof PriceListError ? e.message : "Fichier illisible.");
  }
  const out: PlanningFile = { shifts: [], absences: [], illisibles: [], repos: 0 };
  let reconnu = false;
  const sansJours: FileOther[] = [];
  const lus = () => out.shifts.length + out.absences.length + out.illisibles.length + out.repos;
  for (const f of feuilles) {
    if (f.rows.length > MAX_PLANNING_ROWS)
      throw new PlanningFileError(`Fichier trop long : ${MAX_PLANNING_ROWS} lignes au plus.`);
    const nom = feuilles.length > 1 ? `${f.name.slice(0, 30)}, ` : "";
    const vide = { ligne: `feuille ${f.name.slice(0, 30)}`.trim(), nom: "", date: null };
    const avant = lus();
    const h = f.rows.slice(0, 15).findIndex((r) => colonnesDeListe(r.map((v) => String(v ?? ""))));
    if (h >= 0) {
      reconnu = true;
      lireListe(out, f.rows, h + 1, colonnesDeListe(f.rows[h]!.map((v) => String(v ?? "")))!, monday, nom);
    } else if (lireGrille(out, f.rows, monday, nom)) {
      reconnu = true;
      if (lus() === avant) sansJours.push({ ...vide, texte: "des jours, mais aucun horaire" });
    } else if (f.rows.some((r) => r.some((v) => horairesDe(String(v ?? "")))))
      sansJours.push({ ...vide, texte: "aucun jour reconnu" });
  }
  if (!reconnu)
    throw new PlanningFileError(
      "ALTAIR ne trouve pas les jours dans ce fichier. Il faut une ligne avec les jours (Lundi, Mardi…) et un salarié par ligne, ou des colonnes Salarié, Date, Début et Fin.",
    );
  if (!lus())
    throw new PlanningFileError(
      "ALTAIR trouve des jours dans ce fichier, mais aucun horaire. Écrivez les horaires dans les cases, par exemple « 10h-15h ».",
    );
  // Feuille laissée de côté parce qu'une autre se lisait : dite, jamais passée sous silence.
  out.illisibles.push(...sansJours);
  return out;
}

/* ───────────── Retrouver le salarié ───────────── */

type Personne = { id: string; firstName: string; birthName: string; lastName: string | null };
/** Fiche d'un nom écrit librement : « Camille EXEMPLE », « EXEMPLE Camille », « Camille E. », « Camille » s'il n'y en a qu'une. */
export function trouverSalarie<T extends Personne>(nom: string, equipe: readonly T[]): T | "inconnu" | "plusieurs" {
  const cle = (s: string) => texteNu(s).split(" ").filter(Boolean).sort().join(" ");
  const n = cle(nom);
  const noms = (e: T) => [e.birthName, e.lastName ?? ""].filter((x) => x.trim());
  const un = (xs: T[]) => (xs.length === 1 ? xs[0]! : xs.length ? ("plusieurs" as const) : null);
  const mots = texteNu(nom).split(" ").filter(Boolean);
  return (
    un(equipe.filter((e) => noms(e).some((l) => cle(`${e.firstName} ${l}`) === n))) ??
    un(
      equipe.filter((e) => {
        const p = texteNu(e.firstName);
        return noms(e).some((l) => {
          const i = texteNu(l)[0];
          return !!i && (mots.join(" ") === `${p} ${i}` || mots.join(" ") === `${i} ${p}`);
        });
      }),
    ) ??
    un(equipe.filter((e) => cle(e.firstName) === n)) ??
    // Une équipe ou un poste écrit à côté du nom (« Salle Camille Exemple »).
    un(
      equipe.filter((e) =>
        noms(e).some((l) =>
          texteNu(`${e.firstName} ${l}`)
            .split(" ")
            .every((m) => mots.includes(m)),
        ),
      ),
    ) ??
    "inconnu"
  );
}
