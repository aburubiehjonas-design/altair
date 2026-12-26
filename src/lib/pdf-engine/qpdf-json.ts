/**
 * AltairPDF : description d'un PDF écrite par qpdf (`--json=2`), relue (chantier 20, tour 45). Règle pure.
 *
 * qpdf recopie les nombres tels que le PDF les écrit : « 5. », « -1. », « +.5 » ou « 00.5 », permis dans un PDF, ne le sont
 * pas en JSON. Un document ordinaire d'un vieux logiciel était alors refusé par tous les outils comme « illisible ».
 */
import { compteur, parMorceaux, remplacerMotif, type Morceaux } from "@/lib/files/par-morceaux";

/** Une valeur par ligne : `"clé": 5.,` ou `5.`. Un texte, toujours entre guillemets, n'est jamais touché. */
const NUMBER = /^( *(?:"(?:[^"\\]|\\.)*": )?)([+-]?)(\d*)(?:\.(\d*))?(,?)$/gm;

/** Morceau par morceau : `replace` garde en mémoire tous les nombres trouvés avant d'en changer un seul. */
function* readable(text: string): Morceaux<string> {
  return yield* remplacerMotif(text, NUMBER, compteur(), ([line, before, sign, whole, part, end]) => {
    if (!whole && !part) return line;
    return `${before}${sign === "-" ? "-" : ""}${whole!.replace(/^0+(?=\d)/, "") || "0"}${part ? `.${part}` : ""}${end}`;
  });
}

/** Au-delà, `JSON.parse` arrêterait le serveur plus d'un quart de seconde pour tout le monde. */
const LONG_TEXT = 16_000_000;

/** Un nombre tel que le PDF l'écrit, ou toute autre valeur seule sur sa ligne. */
const leaf = (value: string): unknown => {
  const n = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(value);
  if (!n || (!n[2] && !n[3])) return JSON.parse(value);
  return Number(`${n[1]}${n[2] || "0"}.${n[3] || "0"}`);
};

/**
 * La même description lue ligne par ligne, en rendant la main au serveur : qpdf écrit une valeur, une ouverture ou une
 * fermeture par ligne. Une ligne d'une autre forme est une erreur, comme pour `JSON.parse`.
 */
function* byLine(text: string): Morceaux<unknown> {
  const tired = compteur();
  const open: (Record<string, unknown> | unknown[])[] = [];
  let whole: { value: unknown } | null = null;
  const put = (key: string | null, value: unknown) => {
    const into = open.at(-1);
    if (!into) whole = { value };
    else if (Array.isArray(into)) into.push(value);
    // Jamais par simple affectation : une clé « __proto__ » écrite dans le PDF changerait l'objet lui-même.
    else if (key !== null)
      Object.defineProperty(into, key, { value, enumerable: true, configurable: true, writable: true });
    else throw new SyntaxError("Valeur sans clé");
  };
  for (let from = 0; from < text.length;) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = text.slice(from, end).trim();
    from = end + 1;
    if (tired(line.length)) yield;
    if (!line) continue;
    if (/^[}\]],?$/.test(line)) {
      const box = open.pop();
      if (!box || Array.isArray(box) !== line.startsWith("]")) throw new SyntaxError("Fermeture inattendue");
      continue;
    }
    if (whole && !open.length) throw new SyntaxError("Suite inattendue");
    const named = Array.isArray(open.at(-1)) || !open.length ? null : /^("(?:[^"\\]|\\.)*"): /.exec(line);
    const key = named ? (JSON.parse(named[1]!) as string) : null;
    const value = line.slice(named?.[0].length ?? 0).replace(/,$/, "");
    if (value === "{" || value === "[") {
      const into = value === "[" ? [] : {};
      put(key, into);
      open.push(into);
    } else put(key, leaf(value));
  }
  if (!whole || open.length) throw new SyntaxError("Description coupée");
  return (whole as { value: unknown }).value;
}

/** Erreur (`SyntaxError`) si ce n'est pas une description complète. */
export async function parseQpdfJson<T>(stdout: Buffer): Promise<T> {
  const text = stdout.toString("utf8");
  if (text.length > LONG_TEXT) return (await parMorceaux(byLine(text))) as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return JSON.parse(await parMorceaux(readable(text))) as T;
  }
}
