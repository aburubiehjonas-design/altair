/**
 * « À quoi sert le bouton Transférer ? », « je ne trouve pas Dupliquer la semaine » (tour 210) : la personne lit un mot sur son
 * écran, ou qu'un guide lui a dit de toucher, et le demande tel quel. Ce mot est écrit entre « » dans l'étape qui s'en sert :
 * l'aide le retrouve là, au lieu de chercher le sens de la phrase. Mesuré avant : moins d'une fois sur deux le bon guide.
 */
import { searchKey } from "@/lib/search/pages";
import { pageMatches } from "./page-guides";
import type { HelpGuide } from "./types";

export type ButtonUse = {
  /** Le mot tel qu'il est écrit à l'écran. */ label: string;
  /** Le bouton est là, mais il ne répond pas. */ grey: boolean;
  /** Dit avec « le bouton », « appuyer sur » : aucun doute. Sinon, un sens du lexique passe avant. */ sure: boolean;
  /** Le premier geste est celui de la page d'où vient la personne. */ here?: boolean;
  /** Le même mot est sur plusieurs pages, et rien ne dit laquelle : une étape au hasard tromperait. */ vague?: boolean;
  /** Les autres mots de la question qui disent où : « dans l'inventaire ». */ about: readonly string[];
  /** Un geste par guide qui s'en sert : l'étape où on le touche (`0` : seulement dans le conseil du guide). */
  uses: readonly { guide: HelpGuide; step: number }[];
};

// Les tournures reçoivent la question nettoyée : sans accent, et sans « s » final pour les mots de plus de trois lettres.
const MARK =
  "(?:(?:le|la|l|un|une|ce|cette|du|de la|au|sur|mon) )?(?:petit |gro |fameux? )?(?:bouton|touche|onglet|rubrique|case)(?: (?:qui s appelle|qui dit|nomme|appele|marque|avec ecrit|ou (?:il y a|c est) ecrit|ecrit|intitule))?";
export const BEFORE =
  "(?:(?:et|mai|alor|dan altair|donc) )?(?:(?:ca |il |cela )?sert a quoi|a quoi (?:ca |cela |il )?ser[ts]?|a quoi correspond|c est quoi|qu est ce que c est(?: que)?|que (?:fait|veut dire|signifie)|qu est ce que fait|ca fait quoi|ou (?:est|se trouve|trouver|je trouve|est passe|sont|il est|est ce que je trouve)|(?:je )?(?:n |ne |le |la )*(?:trouve|voi|arrive) (?:pa|plu)s?(?: ou est)?|(?:je |j )?(?:n )?ai pas|(?:il )?(?:n )?(?:y a|manque)(?: pas| plus)?|comment (?:toucher|cliquer|appuyer)(?: sur)?|(?:(?:on|il|elle|l aide|le guide) (?:me |m )?(?:dit|demande|a dit) (?:de |d )?)?(?:toucher|touchez|touche|cliquer|cliquez|clique|appuyer|appuyez|appuie)(?: sur)?|quand je (?:touche|clique|appuie)(?: sur)?|je (?:touche|clique|appuie)(?: sur)?|(?:il |ca )?se passe quoi (?:si|quand) je (?:touche|clique|appuie)(?: sur)?|que se passe t il (?:si|quand) je (?:touche|clique|appuie)(?: sur)?)";
/** Ce qui peut suivre le nom du bouton sans en faire partie. */
export const AFTER =
  /^(?:e?st|sont|reste|ne|n|ni|mai|il|elle|ca|c|dan|sur|et|a|qui|pour|svp|je|j|en|du|de|d|au|aux|pa|marche|fait|sert|gri[se]?e?|grise|bloque|disparu|invisible|rien|quand|depui|chez|la|ici|on|ou|exactement|merci)$/;
const GREY =
  / (?:gri[se]*|grise|bloque|inactif|ne marche|marche pas|ne fonctionne|fonctionne pas|ne fait rien|fait rien|rien ne se passe|ne repond|repond pas) ?/;
const EXPLICIT = new RegExp(`^(?:${BEFORE} )?${MARK} `);
const ASKED = new RegExp(`^${BEFORE} `);
/** « Appuyer sur Corriger » : ce qui suit est forcément un mot de l'écran, même seul. */
const PRESSED =
  /(?: (?:touche[rz]?|clique[rz]?|appu(?:yer|yez|ie)) sur| (?:dit|demande) (?:de |d )?(?:toucher|cliquer)) $/;
/** « Sur le planning il y a un bouton Publier, ça sert à quoi ? » : le bouton est nommé au milieu de la phrase. */
const INSIDE = new RegExp(` ${MARK} `);
const WONDERS =
  / (?:ser[ts]?|quoi|pourquoi|comment|ou|trouve|voi|gri[se]*|grise|marche|fonctionne|repond|rien|manque|disparu) /;
const REGRETS = / (?:erreur|trompee?|efface|supprime|annule|recuperer|defaire) /;
/** « Annuler » tout court a déjà sa réponse ; ces mots-là sont aussi ceux d'une question ordinaire. */
const OWN_ANSWER = new Set(["annuler", "gris", "vert", "rouge", "bleu"]);

type Labels = Map<string, { label: string; uses: { guide: HelpGuide; step: number }[] }>;
const seen = new WeakMap<HelpGuide, { key: string; label: string; step: number }[]>();

/** Mots de l'écran cités par un guide, avec la première étape qui les touche. */
function labelsOf(g: HelpGuide) {
  const known = seen.get(g);
  if (known) return known;
  const list: { key: string; label: string; step: number }[] = [];
  const read = (text: string, step: number) => {
    for (const [, quoted] of text.matchAll(/«([^»]+)»/g)) {
      const label = quoted!.trim();
      const key = searchKey(label);
      if (key.length > 1 && !list.some((l) => l.key === key)) list.push({ key, label, step });
    }
  };
  g.steps.forEach((s, i) => read(s, i + 1));
  read(g.tip ?? "", 0);
  seen.set(g, list);
  return list;
}

function allLabels(guides: readonly HelpGuide[]): Labels {
  const map: Labels = new Map();
  for (const guide of guides)
    for (const { key, label, step } of labelsOf(guide)) {
      const entry = map.get(key) ?? { label, uses: [] };
      entry.uses.push({ guide, step });
      map.set(key, entry);
    }
  return map;
}

/** Le plus long nom de bouton au début de `rest` ; ce qui suit doit être une suite de phrase, pas un autre nom. */
function startsWithLabel(rest: string, labels: Labels, alone: boolean) {
  const words = rest.split(" ");
  for (let n = Math.min(words.length, 12); n > 0; n--) {
    const key = words.slice(0, n).join(" ");
    const found = labels.get(key);
    // « je ne trouve pas factures » reste une question sur les factures : sans le mot « bouton », deux mots au moins.
    if (found && !OWN_ANSWER.has(key) && (alone || n > 1) && (n === words.length || AFTER.test(words[n]!)))
      return { ...found, key, after: words.slice(n).join(" ") };
  }
  return null;
}

/** Où commence le nom du bouton dans la question, et si la phrase dit bien que c'en est un. */
function named(asked: string): { from: number; sure: boolean } | null {
  const start = EXPLICIT.exec(asked)?.[0];
  if (start) return { from: start.length, sure: true };
  const frame = ASKED.exec(asked)?.[0];
  if (frame) return { from: frame.length, sure: PRESSED.test(` ${frame}`) };
  const inside = INSIDE.exec(` ${asked} `);
  if (!inside || !WONDERS.test(` ${asked} `) || REGRETS.test(` ${asked} `)) return null;
  return { from: inside.index + inside[0].length - 1, sure: true };
}

const TALK = new Set(
  searchKey(
    "bouton touche onglet rubrique case sert quoi trouve vois voit marche fonctionne répond gris grisé rien reste dans avec pour toucher cliquer appuyer appuie clique quand comment demande plus page écran altair",
  ).split(" "),
);
const aboutWords = (asked: string, label: string) =>
  asked
    .replace(label, " ")
    .split(" ")
    .filter((w) => w.length > 3 && !TALK.has(w));

/** Combien de ces mots le titre du guide contient : « bouton Valider, inventaire » vise l'inventaire. */
export const titleHas = (g: HelpGuide, about: readonly string[]): number => {
  const title = searchKey(`${g.title} ${g.open}`).split(" ");
  return about.filter((w) => title.includes(w)).length;
};

export function buttonAsked(written: string, guides: readonly HelpGuide[]): ButtonUse | null {
  // « Bouton Valider, inventaire » : ce qui suit la virgule dit où.
  return (
    readButton(searchKey(written), guides) ??
    (written.includes(",") ? readButton(searchKey(written.replaceAll(",", " dans ")), guides) : null)
  );
}

function readButton(asked: string, guides: readonly HelpGuide[]): ButtonUse | null {
  const read = named(asked);
  if (!read) return null;
  const hit = startsWithLabel(asked.slice(read.from), allLabels(guides), read.sure);
  // « Où sont mes factures » parle des factures reçues, pas du bouton « Mes factures » d'une autre page.
  if (!hit || (!read.sure && /^(?:mon|ma|mes) /i.test(hit.label))) return null;
  const steps = hit.uses.filter((u) => u.step);
  return {
    label: hit.label,
    grey: GREY.test(` ${hit.after} `),
    sure: read.sure,
    about: aboutWords(asked, hit.key),
    uses: steps.length ? steps : hit.uses,
  };
}

/** « Enregistrer » est sur trente pages : celle d'où vient la personne passe devant. */
export function buttonHere<H extends { button?: ButtonUse; guides: HelpGuide[] }>(hits: H, from: string | null): H {
  if (!hits.button || !from) return hits;
  const page = from.split(/[?#]/)[0]!;
  const on = (g: HelpGuide) => [g.href.split(/[?#]/)[0]!, ...(g.pages ?? [])].some((p) => pageMatches(p, page));
  const near = hits.button.uses.filter((u) => on(u.guide));
  if (!near.length) return hits;
  const uses = [...near, ...hits.button.uses.filter((u) => !near.includes(u))];
  const guides = [...new Set([...near.map((u) => u.guide), ...hits.guides])].slice(0, Math.max(hits.guides.length, 1));
  return { ...hits, guides, button: { ...hits.button, uses, here: true, vague: false } };
}
