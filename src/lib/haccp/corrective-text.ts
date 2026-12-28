/**
 * HX-01 (audit HACCP v0.610) : une action corrective dit ce qui a été fait. « ok », « vu. », « rien » ou « fait » ne
 * prouvent rien devant un contrôleur : refusés partout où l'on écrit une action (relevé hors plage, réception, écart).
 * Règle pure, sans base : testée dans corrective-text.test.ts.
 */

/** Actions proposées sous le champ d'un relevé hors plage (liste de saisie rapide). */
export const CORRECTIVE_ACTIONS = [
  "Porte mal fermée : refermée, contrôle refait 30 min après",
  "Produits transférés dans un autre équipement",
  "Thermostat réglé, contrôle refait 30 min après",
  "Dégivrage en cours, contrôle refait après",
  "Produits contrôlés : à cœur conformes, conservés",
  "Produits jetés (température trop élevée trop longtemps)",
  "Technicien appelé",
];

/** Mesures immédiates proposées en un geste (le salarié choisit, puis précise en quelques mots). */
export const IMMEDIATE_ACTIONS = [
  { code: "jetes", label: "Produits jetés" },
  { code: "deplaces", label: "Produits mis dans un autre froid" },
  { code: "isoles", label: "Produits isolés, ne pas servir" },
  { code: "fournisseur", label: "Rendus au fournisseur" },
  { code: "technicien", label: "Technicien appelé" },
  { code: "regle", label: "Réglé ou réparé sur place" },
  { code: "refait", label: "Refait (relevé, nettoyage)" },
  { code: "verifie", label: "Vérifié : rien à jeter" },
] as const;

export type ImmediateAction = (typeof IMMEDIATE_ACTIONS)[number]["code"];

export const immediateActionLabel = (code: string | null | undefined) =>
  IMMEDIATE_ACTIONS.find((a) => a.code === code)?.label ?? null;

/** Texte de clôture : la mesure choisie, puis les mots écrits. */
export const composeAction = (immediate: string | null, text: string) => {
  const label = immediateActionLabel(immediate);
  return label ? `${label} : ${text}` : text;
};

/**
 * L'action de clôture est-elle bien celle proposée par le salarié ? (C01-324) Un écart clos autrement (enregistrement annulé,
 * lot sorti du stock, action écrite par le responsable) garde la proposition : son texte n'est pas du salarié pour autant.
 */
export const proposalValidated = (a: {
  immediateAction: string | null;
  proposedAction: string | null;
  actionTaken: string | null;
}) => !!a.proposedAction && a.actionTaken === composeAction(a.immediateAction, a.proposedAction);

export const isImmediateAction = (v: unknown): v is ImmediateAction =>
  typeof v === "string" && IMMEDIATE_ACTIONS.some((a) => a.code === v);

const JUNK = new Set([
  "ok",
  "okay",
  "oui",
  "non",
  "vu",
  "fait",
  "rien",
  "ras",
  "r a s",
  "nc",
  "na",
  "n a",
  "test",
  "x",
  "rien a signaler",
  "c est fait",
  "cest fait",
  "deja fait",
  "ok fait",
  "vu ok",
  "voir",
  "idem",
  "pareil",
  "bon",
  "valide",
  "termine",
]);

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const CORRECTIVE_TEXT_HELP =
  "Dites en quelques mots ce qui a été fait (ex. « produits jetés, frigo réglé à 2 °C », « technicien appelé »).";

/** Renvoie le message d'erreur si le texte ne décrit pas une action, sinon null. */
export function correctiveTextProblem(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  const n = normalize(t);
  const words = n.split(" ").filter((w) => /[a-z]/.test(w));
  const letters = n.replace(/[^a-z]/g, "").length;
  if (t.length < 10 || words.length < 2 || letters < 8 || JUNK.has(n)) return CORRECTIVE_TEXT_HELP;
  return null;
}

/**
 * Action corrective d'une saisie faite sans réseau (C01-088). La refuser au retour du réseau ferait perdre la mesure hors
 * plage elle-même, une fois l'équipe partie : elle est enregistrée, l'écart s'ouvre et le texte dit qu'il reste à préciser.
 */
export function offlineCorrectiveText(text: string | null | undefined): string {
  const t = (text ?? "").trim();
  if (!correctiveTextProblem(t)) return t;
  return `${t ? `« ${t.slice(0, 200)} »` : "Action non indiquée"} : à préciser (saisi sans réseau)`;
}

/** Fiche retirée après la saisie faite sans réseau : elle existait encore à ce moment-là, la saisie compte. */
export const activeAt = (archivedAt: Date | string | null | undefined, at: Date | null | undefined): boolean =>
  !archivedAt || (!!at && new Date(archivedAt).getTime() > at.getTime());

/**
 * Sépare « Constat. 1. Première consigne. 2. Deuxième consigne. » en constat et consignes. Une seule suite 1, 2, 3… compte :
 * « 3 °C. 2 produits » ou un numéro de lot ne sont jamais coupés.
 */
export function splitSteps(text: string): { intro: string; steps: string[] } {
  const starts: { at: number; from: number }[] = [];
  for (const m of text.matchAll(/(^|\s)(\d{1,2})\. (?=\p{Lu})/gu))
    if (Number(m[2]) === starts.length + 1) starts.push({ at: m.index, from: m.index + m[0].length });
  if (starts.length < 2) return { intro: text, steps: [] };
  return {
    intro: text.slice(0, starts[0]!.at).trim(),
    steps: starts.map((x, i) => text.slice(x.from, starts[i + 1]?.at).trim()),
  };
}

/**
 * Fin d'un refroidissement non conforme, à l'écran (C01-499) : champ encore vide, le refus dit d'abord pourquoi une action est
 * demandée ; « dites en quelques mots ce qui a été fait » seul ne disait pas que le plat était encore trop chaud.
 */
export function refusFinRefroidissement(
  ecrit: string,
  r: { objectifAtteint: boolean; objectif: string; delai: string },
): string | null {
  const probleme = correctiveTextProblem(ecrit);
  if (!probleme) return null;
  if (ecrit.trim()) return `Action corrective : ${probleme}`;
  const raison = r.objectifAtteint
    ? `Le délai de ${r.delai} est dépassé`
    : `Le plat n'est pas descendu sous ${r.objectif.replace(/[.,]0+$/, "").replace(".", ",")} °C`;
  return `${raison} : pour terminer, écrivez ce que vous faites du produit (jeté, consommé tout de suite…).`;
}
