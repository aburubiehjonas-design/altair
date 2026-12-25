/**
 * Cherche les expressions régulières qui peuvent bloquer le serveur (audit 360°, chantier 13, tour 56). Pour chaque
 * répétition, le programme compose des textes que l'expression accepte, les répète, ajoute une fin qu'elle refuse, et mesure.
 * Lancé dans un fil à part par `expressions-lentes.test.ts` : une expression bloquée ne s'interrompt pas, le fil est arrêté.
 */
const { parentPort, workerData } = require("node:worker_threads");
const { RegExpParser } = require("@eslint-community/regexpp");

const { regles } = workerData;

// Hasard toujours identique : le même code donne le même résultat à chaque passage.
let graine = 1;
const hasard = (n) => (graine = (graine * 48271) % 2147483647) % n;

const AUTRES = ["a", " ", "1", "x", "-", ",", "é", "/"];
function lettre(n) {
  if (n.type === "Character") return String.fromCodePoint(n.value);
  if (n.type === "CharacterClassRange")
    return String.fromCodePoint(n.min.value + hasard(Math.min(3, n.max.value - n.min.value + 1)));
  if (n.type === "CharacterSet") {
    if (n.kind === "any") return "ab 1"[hasard(4)];
    if (n.kind === "space") return n.negate ? "a" : " \t"[hasard(2)];
    if (n.kind === "digit") return n.negate ? "a" : "1";
    if (n.kind === "word") return n.negate ? " " : "a1"[hasard(2)];
    return n.negate ? " " : "a";
  }
  if (n.type !== "CharacterClass") return "a";
  if (!n.negate) return n.elements.length ? lettre(n.elements[hasard(n.elements.length)]) : "";
  return AUTRES.find((c) => new RegExp(`^${n.raw}$`, "u").test(c)) ?? "a";
}

/** Un texte accepté par ce morceau d'expression. */
function phrase(n) {
  if (n.type === "Alternative") return n.elements.map(phrase).join("");
  if (n.type === "Group" || n.type === "CapturingGroup") return phrase(n.alternatives[hasard(n.alternatives.length)]);
  if (n.type === "Assertion" || n.type === "Backreference") return "";
  if (n.type !== "Quantifier") return lettre(n);
  return Array.from({ length: n.min + hasard(Math.min(n.max - n.min, 2) + 1) }, () => phrase(n.element)).join("");
}

/** Ce qui précède ce morceau dans l'expression, pour que la lecture arrive jusqu'à lui. */
function avant(n) {
  let s = "";
  for (let p = n.parent; p; n = p, p = n.parent)
    if (p.type === "Alternative") s = p.elements.slice(0, p.elements.indexOf(n)).map(phrase).join("") + s;
  return s;
}

/** Chaque choix d'un groupe répété, répété seul : « paye » lu par deux choix du même groupe se voit ainsi à coup sûr. */
function* morceaux(q) {
  const e = q.element;
  if (e.alternatives) for (const a of e.alternatives) for (let i = 0; i < 3; i++) yield phrase(a);
  for (let i = 0; i < 8; i++) yield phrase(e);
  for (let i = 0; i < 3; i++) yield phrase(e) + phrase(e);
}

function repetitions(n, trouvees = []) {
  if (n.type === "Quantifier" && n.max > 8) trouvees.push(n);
  for (const enfant of [...(n.alternatives ?? []), ...(n.type === "Alternative" ? n.elements : [])])
    repetitions(enfant, trouvees);
  if (n.element) repetitions(n.element, trouvees);
  return trouvees;
}

const mesure = (re, s) => {
  const debut = performance.now();
  re.test(s);
  return performance.now() - debut;
};

const FINS = [" !\u0001", "\n\u0001"];
for (const [i, r] of regles.entries()) {
  const { longueur } = r;
  const flags = r.flags.replace(/[gy]/g, "");
  let ast;
  try {
    ast = new RegExpParser().parsePattern(r.source, 0, r.source.length, {
      unicode: flags.includes("u"),
      unicodeSets: flags.includes("v"),
    });
  } catch {
    continue;
  }
  const re = new RegExp(r.source, flags);
  let pire = 0,
    texte = "";
  const vus = new Set();
  for (const q of repetitions(ast))
    for (const m of morceaux(q)) {
      if (!m || vus.has(m)) continue;
      vus.add(m);
      for (const fin of FINS) {
        const s = (avant(q) + m.repeat(Math.ceil(longueur / m.length))).slice(0, longueur) + fin;
        parentPort.postMessage({ i, texte: s });
        let d = mesure(re, s);
        // Une mesure longue est refaite : une machine occupée ne doit pas accuser une expression saine.
        if (d > 20) d = Math.min(d, mesure(re, s), mesure(re, s));
        if (d > pire) [pire, texte] = [d, s];
      }
    }
  parentPort.postMessage({ i, pire, texte });
}
parentPort.postMessage({ fini: true });
