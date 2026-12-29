/**
 * Ouverture d'un PDF avec pdf-lib, travail et mémoire bornés (audit 360°, C13-084). Serveur seulement.
 *
 * pdf-lib fait confiance au fichier : il le lit dans le processus qui sert toutes les pages, sans limite de travail ni de
 * mémoire. Ici, le vrai lecteur de pdf-lib est suivi octet par octet. Chercher les pièges dans le fichier avant de l'ouvrir ne
 * suffit pas : la même chose s'écrit de plusieurs façons dans un PDF.
 *
 * Seule porte d'entrée : `PDFDocument.load` n'est appelé nulle part ailleurs (tests/unit/ouverture-pdf.test.ts).
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObjectStreamParser,
  PDFPageLeaf,
  PDFPageTree,
  PDFParser,
  PDFRawStream,
  PDFRef,
  PDFXRefStreamParser,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";
import { PdfEngineError, runEngine } from "./exec";
import { streamBytes } from "./stream-bytes";

/** Un vrai document se lit en moins de 8 pas par octet ; au-delà de 12, le fichier fait relire sans cesse les mêmes. */
const STEPS_PER_BYTE = 12;
const FREE_STEPS = 1_000_000;
/** Objets regroupés et compressés, une fois ouverts, dans tout le document. */
export const OBJECTS_MAX_BYTES = 100_000_000;
/** Valeurs lues dans tout le document (nombres, textes, listes…) : environ 100 octets de mémoire chacune. */
export const MAX_VALUES = 5_000_000;
/** Un objet se lit d'une traite, sans que le serveur réponde à personne : aucun vrai document n'en a d'aussi long. */
export const MAX_OBJECT_VALUES = 1_000_000;
/** Valeurs et objets lus entre deux pauses. */
const VALUES_PER_TICK = 100_000;
const OBJECTS_PER_TICK = 1500;
/** pdf-lib garde pour toujours chaque nom et chaque numéro d'objet rencontrés : un document n'en apporte pas des millions. */
const MAX_NAMES = 100_000;
const MAX_NAMES_LENGTH = 4_000_000;
const USUAL_OBJECT_NUMBER = 1_000_000;
const MAX_ODD_REFS = 10_000;
/** Objets illisibles ou nombres démesurés : pdf-lib écrit une ligne de journal pour chacun. */
const MAX_ODDITIES = 2_000;
export const MAX_TREE_PAGES = 20_000;
const MAX_TREE_NODES = 60_000;
const MAX_TREE_DEPTH = 500;

const tooHeavy = () => new PdfEngineError("Ce PDF est trop lourd ou trop abîmé pour être ouvert.");

interface Budget {
  steps: number;
  opened: number;
  values: number;
  /** `values` au début de l'objet en cours. */
  before: number;
  names: Set<PDFObject>;
  namesLength: number;
  oddRefs: number;
  oddities: number;
}
/** Partie interne des lecteurs de pdf-lib dont dépend ce fichier (version figée dans package.json). */
interface Reader {
  bytes: { next(): number; peek(): number; done(): boolean };
  context: PDFContext;
  matchKeyword(k: number[]): boolean;
  skipWhitespaceAndComments(): void;
  parseObject(): PDFObject;
  parseName(): PDFName;
  parseRawNumber(): number;
  parseNumberOrRef(): PDFObject;
  parseIndirectObjectHeader?(): PDFRef;
  tryToParseInvalidIndirectObject?(): PDFRef;
  maybeParseCrossRefSection?(): void;
  shouldWaitForTick(): boolean;
  parseOffsetsAndObjectNumbers?(): { objectNumber: number; offset: number }[];
}

const budgets = new WeakMap<PDFContext, Budget>();
const XREF = [...Buffer.from("xref")];
/** Chiffres, blancs, « n » et « f » : tout ce que contient une table des positions. */
const TABLE = new Set(Buffer.from("0123456789nf \t\r\n\f\0"));
/** Blancs et séparateurs : ce qui finit un nom. */
const NAME_ENDS = new Set(Buffer.from("\0\t\n\f\r ()<>[]{}/%"));
const SLASH = 0x2f;
/** « #2f » vaut « #2F », mais pdf-lib ne lit que les majuscules : il réécrivait « text#2fxml » en « text#232fxml ». */
const upperEscapes = (name: string) =>
  name.includes("#") ? name.replace(/#[0-9A-Fa-f]{2}/g, (h) => h.toUpperCase()) : name;

/** Chaque dépassement lève une erreur ; `spent` reste dépassé, donc la reprise après erreur de pdf-lib échoue aussi. */
function follow(r: Reader, length: number, b: Budget): void {
  b.steps += length * STEPS_PER_BYTE;
  const { bytes } = r;
  const next = bytes.next.bind(bytes);
  bytes.next = () => {
    if (--b.steps < 0) throw tooHeavy();
    return next();
  };
  const oddRef = (ref: PDFRef) => {
    if ((ref.objectNumber > USUAL_OBJECT_NUMBER || ref.generationNumber > 0) && ++b.oddRefs > MAX_ODD_REFS) stop(b);
    return ref;
  };
  const value = r.parseObject.bind(r);
  r.parseObject = () => {
    if (++b.values > MAX_VALUES || b.values - b.before > MAX_OBJECT_VALUES) stop(b);
    return value();
  };
  const name = r.parseName.bind(r);
  r.parseName = () => {
    // Pas de barre oblique : pdf-lib dira l'erreur.
    if (bytes.peek() !== SLASH) return name();
    bytes.next();
    let read = "";
    while (!bytes.done() && !NAME_ENDS.has(bytes.peek())) read += String.fromCharCode(bytes.next());
    const n = PDFName.of(upperEscapes(read));
    if (!b.names.has(n)) {
      b.names.add(n);
      b.namesLength += n.asString().length;
      if (b.names.size > MAX_NAMES || b.namesLength > MAX_NAMES_LENGTH) stop(b);
    }
    return n;
  };
  const number = r.parseRawNumber.bind(r);
  r.parseRawNumber = () => {
    const n = number();
    if (n > Number.MAX_SAFE_INTEGER && ++b.oddities > MAX_ODDITIES) stop(b);
    return n;
  };
  const numberOrRef = r.parseNumberOrRef.bind(r);
  r.parseNumberOrRef = () => {
    const o = numberOrRef();
    return o instanceof PDFRef ? oddRef(o) : o;
  };
  const header = r.parseIndirectObjectHeader?.bind(r);
  if (header) r.parseIndirectObjectHeader = () => oddRef(header());
  const invalid = r.tryToParseInvalidIndirectObject?.bind(r);
  if (invalid)
    r.tryToParseInvalidIndirectObject = () => {
      if (++b.oddities > MAX_ODDITIES) stop(b);
      return invalid();
    };
  // Table des positions : pdf-lib la lit sans s'en servir. Passée sans rien garder.
  if (r.maybeParseCrossRefSection)
    r.maybeParseCrossRefSection = () => {
      r.skipWhitespaceAndComments();
      if (r.matchKeyword(XREF)) while (!bytes.done() && TABLE.has(bytes.peek())) bytes.next();
    };
  const table = r.parseOffsetsAndObjectNumbers?.bind(r);
  if (table)
    r.parseOffsetsAndObjectNumbers = () => {
      const rows = table();
      for (const { objectNumber } of rows)
        if (objectNumber > USUAL_OBJECT_NUMBER && ++b.oddRefs > MAX_ODD_REFS) stop(b);
      return rows;
    };
}
/** Plus aucun pas permis : pdf-lib ne peut pas passer à l'objet suivant après cette erreur. */
function stop(b: Budget): never {
  b.steps = 0;
  throw tooHeavy();
}

const N = PDFName.of("N");
const objectStream = PDFObjectStreamParser.forStream;
PDFObjectStreamParser.forStream = (raw, wait) => {
  const b = budgets.get(raw.dict.context);
  if (!b) return objectStream(raw, wait);
  let bytes: Uint8Array;
  try {
    bytes = streamBytes(raw, Math.max(1, OBJECTS_MAX_BYTES - b.opened));
  } catch (e) {
    if (e instanceof PdfEngineError) stop(b);
    throw e;
  }
  b.opened += bytes.length;
  const dict = PDFDict.withContext(raw.dict.context);
  for (const [k, v] of raw.dict.entries())
    if (k !== PDFName.of("Filter") && k !== PDFName.of("DecodeParms")) dict.set(k, v);
  if (Number(dict.lookup(N)?.toString()) > MAX_VALUES) stop(b);
  const parser = objectStream(PDFRawStream.of(dict, bytes), wait);
  follow(parser as unknown as Reader, bytes.length, b);
  return parser;
};

/** Table des positions compressée : pdf-lib n'en garde que l'en-tête, mais crée d'abord autant de lignes qu'elle en annonce. */
const xrefStream = PDFXRefStreamParser.forStream;
PDFXRefStreamParser.forStream = (raw) => {
  if (!budgets.has(raw.dict.context)) return xrefStream(raw);
  const { dict } = raw;
  const get = (k: string) => dict.get(PDFName.of(k));
  return {
    parseIntoContext: () => {
      dict.context.trailerInfo = { Root: get("Root"), Encrypt: get("Encrypt"), Info: get("Info"), ID: get("ID") };
      return [];
    },
  } as unknown as PDFXRefStreamParser;
};

/** L'arbre des pages peut citer dix fois la même branche, dix fois de suite : mille octets annoncent dix millions de pages. */
function checkPageTree(doc: PDFDocument): void {
  let nodes = 0,
    pages = 0;
  const visit = (tree: PDFPageTree, depth: number) => {
    const kids = tree.Kids();
    if (depth > MAX_TREE_DEPTH) throw tooHeavy();
    for (let i = 0; i < kids.size(); i++) {
      const kid = kids.lookup(i);
      // Page écrite dans la liste même, sans numéro d'objet : tous les autres lecteurs l'acceptent, pdf-lib en exige un.
      if (kid && !(kids.get(i) instanceof PDFRef)) kids.set(i, doc.context.register(kid));
      if (kid instanceof PDFPageLeaf) pages++;
      if (++nodes > MAX_TREE_NODES || pages > MAX_TREE_PAGES) throw tooHeavy();
      if (kid instanceof PDFPageTree) visit(kid, depth + 1);
    }
  };
  visit(doc.catalog.Pages(), 0);
}

/**
 * Comme `PDFDocument.load` : erreur de pdf-lib si le PDF est protégé ou abîmé, `PdfEngineError` s'il est trop lourd à lire.
 * `updateMetadata: false` garde le logiciel et les dates écrits dans le document.
 */
export async function openPdf(bytes: Uint8Array, opts: { updateMetadata?: boolean } = {}): Promise<PDFDocument> {
  const parser = PDFParser.forBytesWithOptions(bytes);
  const r = parser as unknown as Reader;
  const b: Budget = {
    steps: FREE_STEPS,
    opened: 0,
    values: 0,
    before: 0,
    names: new Set(),
    namesLength: 0,
    oddRefs: 0,
    oddities: 0,
  };
  budgets.set(r.context, b);
  follow(r, bytes.length, b);
  // Appelé après chaque objet, y compris regroupé : la pause dépend du travail fait, pas du seul nombre d'objets.
  let [objects, values] = [0, 0];
  r.shouldWaitForTick = () => {
    b.before = b.values;
    if (++objects < OBJECTS_PER_TICK && b.values - values < VALUES_PER_TICK) return false;
    [objects, values] = [0, b.values];
    return true;
  };
  const context = await parser.parseDocument();
  // Constructeur privé pour TypeScript seulement : c'est ce qu'appelle `PDFDocument.load`.
  const Doc = PDFDocument as unknown as new (c: PDFContext, ignore: boolean, update: boolean) => PDFDocument;
  const doc = new Doc(context, false, opts.updateMetadata ?? true);
  // Document sans arbre de pages : la suite de l'appelant dira ce qui manque, comme avant.
  if (doc.catalog.get(PDFName.of("Pages"))) checkPageTree(doc);
  return doc;
}

/** Le PDF rangé à `path`, prêt à modifier. Une écriture que pdf-lib ne comprend pas est d'abord remise au propre par qpdf. */
export async function openFile(dir: string, path: string): Promise<PDFDocument> {
  const open = async (from: string) => openPdf(await readFile(from), { updateMetadata: false });
  return open(path).catch(async (e: unknown) => {
    if (e instanceof PdfEngineError) throw e;
    const clean = join(dir, `propre-${randomBytes(6).toString("hex")}.pdf`);
    const r = await runEngine("qpdf", ["--warning-exit-0", path, clean], { cwd: dir });
    if (r.code !== 0) throw e;
    return open(clean);
  });
}
