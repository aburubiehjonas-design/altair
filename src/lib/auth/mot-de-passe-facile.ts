import { COMMON_PASSWORDS } from "@/lib/auth/common-passwords";

/** Mots français ou de clavier à la base des mots de passe les plus essayés, en plus de la liste des plus courants. */
const MOTS_USES = new Set(
  (
    "monmotdepasse motdepasse motdepass mdp administrateur administrator admin root user utilisateur pass passe password " +
    "azertyuiop azerty qwerty qsdfghjklm qwertyuiop asdfghjkl wxcvbn aqwzsx bienvenue welcome bonjour coucou " +
    "jetaime secret changeme changezmoi temporaire provisoire identifiant connexion altair " +
    "france paris marseille lyon toulouse nice nantes montpellier strasbourg bordeaux lille rennes"
  ).split(" "),
);
/** Au-delà, les chiffres ajoutés comptent eux-mêmes comme un secret, sauf s'ils forment une suite. */
const CHIFFRES_HABILLAGE = 6;
/** Rangées de clavier (AZERTY puis QWERTY), alphabet et chiffres : deux signes voisins y forment une suite. */
const RANGEES = [
  "azertyuiop",
  "qsdfghjklm",
  "wxcvbn",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "abcdefghijklmnopqrstuvwxyz",
  "01234567890",
];
const VOISINS = new Set(RANGEES.flatMap((r) => [...r].slice(1).flatMap((c, i) => [r[i]! + c, c + r[i]!])));
/** Colonne de chaque touche, de gauche à droite, sur un clavier AZERTY puis QWERTY. */
const COLONNES = [
  ["1234567890", "azertyuiop", "qsdfghjklm", "wxcvbn"],
  ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"],
].map((rangs) => new Map(rangs.flatMap((r) => [...r].map((c, i) => [c, i] as const))));

/** Signes mis à la place d'une lettre dans « P@ssw0rd » ou « 4dm1n » ; le 1 remplace un i ou un l. */
const DEGUISEMENTS: Record<string, string> = { "@": "a", $: "s", "0": "o", "3": "e", "4": "a", "5": "s", "7": "t" };

const estUse = (mot: string) => MOTS_USES.has(mot) || COMMON_PASSWORDS.has(mot);

/** Au moins 80 % des signes suivent le précédent : « 111222333444 », « azertyqwerty », « 123456654321 ». */
function suite(s: string): boolean {
  if (s.length < 5) return false;
  let voisins = 0;
  for (let i = 1; i < s.length; i++) if (s[i] === s[i - 1] || VOISINS.has(s[i - 1]! + s[i]!)) voisins++;
  return voisins >= 0.8 * (s.length - 1);
}
/** Les doigts descendent le clavier colonne par colonne : « aqwzsxedcrfv », « 1qaz2wsx3edc » (C18-058). */
function colonnesDuClavier(s: string): boolean {
  if (s.length < 9) return false;
  return COLONNES.some((col) => {
    let proches = 0;
    for (let i = 1; i < s.length; i++) {
      const a = col.get(s[i - 1]!);
      const b = col.get(s[i]!);
      if (a !== undefined && b !== undefined && Math.abs(a - b) <= 1) proches++;
    }
    return proches >= 0.9 * (s.length - 1);
  });
}
/** Une suite, ou deux suites entremêlées : « 1q2w3e4r5t6y », « 010203040506 ». */
const suiteOuTresse = (s: string) =>
  suite(s) || colonnesDuClavier(s) || (suite(s.replace(/(.)./gu, "$1")) && suite(s.replace(/.(.?)/gu, "$1")));

/**
 * Un mot usé, seul ou répété, ou deux mots usés collés : « adminadmin », « azertybonjour ». Séparés par un signe, deux mots
 * différents restent acceptés (« Bonjour-Restaurant-26 »).
 */
function motsUses(texte: string): boolean {
  const lettres = texte.replace(/[^a-z]/g, "");
  if (lettres.length < 3) return false;
  const mot = /^(.+?)\1*$/.exec(lettres)![1]!;
  if (estUse(lettres) || estUse(mot)) return true;
  // Lettres éparpillées entre des chiffres et des signes : une suite y serait un hasard, comme dans un mot de passe généré.
  if (!texte.includes(lettres)) return false;
  if (suite(lettres) || colonnesDuClavier(lettres)) return true;
  for (let i = 3; i <= lettres.length - 3; i++)
    if (estUse(lettres.slice(0, i)) && estUse(lettres.slice(i))) return true;
  return false;
}

/**
 * Refuse les mots de passe trop courants (v0.412, audit SEC-001, CNIL délibération 2022-100) : liste des plus utilisés,
 * un même morceau répété (« altairaltair »), les suites (« 123456789012 », « 111222333444 », « azertyqwerty ») et un ou
 * deux mots usés habillés de chiffres ou de signes (« MotDePasse2026! », C18-046), même déguisés (« P@ssw0rd2026! »,
 * C18-052). La longueur minimale est celle choisie par le porteur (12 caractères), sans règle de composition.
 */
export function isTooCommon(pw: string): boolean {
  const p = pw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (COMMON_PASSWORDS.has(p) || /^(.{1,6})\1+$/u.test(p) || suiteOuTresse(p)) return true;
  // Tel quel, puis les signes glissés entre des lettres (ou en tête) ramenés à la lettre qu'ils imitent.
  return [p, ...["i", "l"].map((un) => demasque(p, un))].some((t) => {
    const chiffres = t.replace(/\D/g, "");
    // Le mot sans ce qui l'habille (espaces, signes, chiffres), « altair-2026-altair » ramené à « altair ».
    return (chiffres.length <= CHIFFRES_HABILLAGE || suiteOuTresse(chiffres)) && motsUses(t);
  });
}

const demasque = (p: string, un: string) =>
  p.replace(/(?<=^|[a-z])[@$013457!]+(?=[a-z])/g, (s) =>
    [...s].map((c) => (c === "1" || c === "!" ? un : DEGUISEMENTS[c]!)).join(""),
  );
