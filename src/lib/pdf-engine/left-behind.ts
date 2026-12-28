/**
 * AltairPDF, pages retirées d'un document (chantier 20, tour 92). Le contenu d'une page part avec elle, mais le fichier gardait ce
 * que le document en disait ailleurs : le texte lu à voix haute, les champs de formulaire, les titres de l'ancien sommaire.
 * Invisible à l'écran, il se retrouvait en ouvrant le fichier avec un autre logiciel. Serveur seulement.
 */
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import type { Morceaux } from "@/lib/files/par-morceaux";

const N = PDFName.of;
/** Repères et champs suivis au plus : au-delà, ils sont retirés en entier plutôt que gardés sans avoir été vus. */
const MOST = 500_000;
const PAUSE = 5_000;
/** Ce qu'un repère dit de son contenu : faux, et bavard, dès qu'une partie de ce contenu est partie. */
const SAYS = ["ActualText", "Alt", "E", "T"].map(N);

const listOf = (doc: PDFDocument, o: PDFObject | undefined): PDFObject[] => {
  const v = doc.context.lookup(o);
  return v instanceof PDFArray ? v.asArray() : v && o ? [o] : [];
};

type Kept = { pages: Set<string>; annots: Set<PDFObject> };

/** Pages du document, et notes, liens et champs qui s'y trouvent. */
function* present(doc: PDFDocument): Morceaux<Kept> {
  const annots = new Set<PDFObject>();
  let n = 0;
  const pages = doc.getPages();
  for (const page of pages)
    for (const raw of listOf(doc, page.node.get(N("Annots")))) {
      const a = doc.context.lookup(raw);
      if (a) annots.add(a);
      if (++n % PAUSE === 0) yield;
    }
  return { pages: new Set(pages.map((p) => p.ref.toString())), annots };
}

/** `live` : une partie au moins est encore là ; « vide » : rien dessous, elle suit le sort de la branche qui la porte. */
type State = boolean | "vide";
type Node = { dict: PDFDict; kids: { raw: PDFObject; node?: Node; live: State }[]; live: State };

/**
 * Arbre dont les branches sans rien de présent sont coupées ; ses nœuds restés, ou null s'il est trop grand pour être suivi.
 * `leaf` : pour un enfant qui n'est pas une branche, est-il encore là ? Indéfini : c'est une branche.
 */
function* pruned(
  doc: PDFDocument,
  top: PDFObject | undefined,
  key: "K" | "Kids",
  leaf: (raw: PDFObject, parent: PDFDict | null) => boolean | undefined,
  bare: (dict: PDFDict) => State,
): Morceaux<{ live: Set<PDFObject>; top: PDFObject[]; cut: Set<PDFDict> } | null> {
  const seen = new Set<PDFObject>();
  const order: Node[] = [];
  const expand = (list: PDFObject[], parent: PDFDict | null): Node["kids"] =>
    list.map((raw) => {
      const there = leaf(raw, parent);
      if (there !== undefined) return { raw, live: there };
      const dict = doc.context.lookup(raw);
      if (!(dict instanceof PDFDict) || seen.has(dict)) return { raw, live: false };
      seen.add(dict);
      const node: Node = { dict, kids: [], live: false };
      order.push(node);
      return { raw, node, live: false };
    });
  const roots = expand(listOf(doc, top), null);
  // `order` grandit pendant sa lecture : chaque branche y passe avant ses enfants.
  for (let i = 0; i < order.length; i++) {
    if (order.length > MOST) return null;
    order[i]!.kids = expand(listOf(doc, order[i]!.dict.get(N(key))), order[i]!.dict);
    if (i % PAUSE === 0) yield;
  }
  const stateOf = (k: Node["kids"][number]) => k.node?.live ?? k.live;
  for (let i = order.length - 1; i >= 0; i--) {
    const node = order[i]!;
    const states = node.kids.map(stateOf);
    if (!states.length) node.live = bare(node.dict);
    else node.live = states.includes(true) || (states.every((s) => s === "vide") && "vide");
    if (i % PAUSE === 0) yield;
  }
  const live = new Set<PDFObject>();
  const cut = new Set<PDFDict>();
  for (const [i, node] of order.entries()) {
    if (i % PAUSE === 0) yield;
    if (node.live !== true) continue;
    live.add(node.dict);
    const kept = node.kids.filter(stateOf);
    // Une case vide d'un tableau gardé garde sa place dans la ligne.
    for (const k of kept) if (k.node) k.node.live = true;
    if (kept.length === node.kids.length) continue;
    cut.add(node.dict);
    node.dict.set(N(key), doc.context.obj(kept.map((k) => k.raw)));
  }
  return { live, top: roots.filter((k) => stateOf(k) === true).map((k) => k.raw), cut };
}

/** Couples clé et valeur d'un arbre de noms ou de nombres ; null s'il est trop grand. */
function* pairsOf(doc: PDFDocument, root: PDFObject | undefined, key: "Nums" | "Names") {
  const pairs: [PDFObject, PDFObject][] = [];
  const todo = [root];
  const seen = new Set<PDFObject>();
  while (todo.length) {
    const node = doc.context.lookup(todo.pop());
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    for (const kid of listOf(doc, node.get(N("Kids"))).reverse()) todo.push(kid);
    const list = listOf(doc, node.get(N(key)));
    for (let i = 0; i + 1 < list.length; i += 2) pairs.push([list[i]!, list[i + 1]!]);
    if (pairs.length > MOST || todo.length > MOST) return null;
    yield;
  }
  return pairs;
}

const untagged = (doc: PDFDocument) => {
  for (const k of ["StructTreeRoot", "MarkInfo"]) doc.catalog.delete(N(k));
};

/** Repères de lecture (titres, paragraphes, tableaux) : ceux des pages retirées partent, avec le texte qu'ils portent. */
function* trimmedTags(doc: PDFDocument, kept: Kept): Morceaux<void> {
  const c = doc.context;
  const root = c.lookup(doc.catalog.get(N("StructTreeRoot")));
  if (!(root instanceof PDFDict)) return;
  const forget = () => untagged(doc);
  const onPage = (d: PDFDict | null) => {
    const page = d?.get(N("Pg"));
    return page instanceof PDFRef && kept.pages.has(page.toString());
  };
  const tree = yield* pruned(
    doc,
    root.get(N("K")),
    "K",
    (raw, parent) => {
      const o = c.lookup(raw);
      if (o instanceof PDFNumber) return onPage(parent);
      if (!(o instanceof PDFDict)) return false;
      const type = c.lookup(o.get(N("Type")));
      const there = onPage(o.has(N("Pg")) ? o : parent);
      if (type === N("MCR")) return there;
      if (type !== N("OBJR")) return undefined;
      const target = c.lookup(o.get(N("Obj")));
      return target instanceof PDFDict && target.has(N("Rect")) ? kept.annots.has(target) : !!target && there;
    },
    (dict) => {
      if (dict.has(N("Pg"))) return onPage(dict);
      // Rien ne dit de quelle page vient le texte que porte une case vide.
      for (const k of SAYS) dict.delete(k);
      return "vide";
    },
  );
  const parents = tree && (yield* pairsOf(doc, root.get(N("ParentTree")), "Nums"));
  const ids = tree && (yield* pairsOf(doc, root.get(N("IDTree")), "Names"));
  if (!tree?.top.length || !parents || !ids) return forget();
  const alive = (raw: PDFObject) => tree.live.has(c.lookup(raw)!);
  root.set(N("K"), c.obj(tree.top));
  let n = 0;
  for (const dict of tree.live) {
    if (!(dict instanceof PDFDict)) continue;
    if (tree.cut.has(dict)) for (const k of SAYS) dict.delete(k);
    if (dict.has(N("Pg")) && !onPage(dict)) dict.delete(N("Pg"));
    if (dict.has(N("Ref"))) dict.set(N("Ref"), c.obj(listOf(doc, dict.get(N("Ref"))).filter(alive)));
    if (++n % PAUSE === 0) yield;
  }
  const nums: PDFObject[] = [];
  for (const [key, value] of parents) {
    const list = c.lookup(value);
    if (list instanceof PDFArray) {
      const own = list.asArray();
      if (own.some(alive)) nums.push(key, c.obj(own.map((raw) => (alive(raw) ? raw : null))));
    } else if (alive(value)) nums.push(key, value);
    if (++n % PAUSE === 0) yield;
  }
  root.set(N("ParentTree"), c.obj({ Nums: nums }));
  const named = ids.filter(([, value]) => alive(value));
  if (named.length) root.set(N("IDTree"), c.obj({ Names: named.flat(), Limits: [named[0]![0], named.at(-1)![0]] }));
  else root.delete(N("IDTree"));
}

const bare = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

/**
 * Texte de remplacement (« ActualText ») des passages `ids` d'une page dont des lettres viennent de partir : un lecteur d'écran dirait
 * encore l'ancien prix. `said` : lignes parties ; ce que dit un repère plus large ne tombe que s'il les cite.
 */
export function* silenced(doc: PDFDocument, page: PDFPage, ids: ReadonlySet<number>, said: string[]): Morceaux<void> {
  const c = doc.context;
  const root = c.lookup(doc.catalog.get(N("StructTreeRoot")));
  if (!(root instanceof PDFDict) || !ids.size) return;
  const gone = said.map(bare).filter(Boolean);
  const here = page.ref.toString();
  const seen = new Set<PDFObject>();
  const todo: { raw: PDFObject; up: Tag | null }[] = listOf(doc, root.get(N("K"))).map((raw) => ({ raw, up: null }));
  type Tag = { dict: PDFDict; up: Tag | null; done?: boolean };
  let n = 0;
  while (todo.length) {
    if (++n > MOST) return untagged(doc);
    if (n % PAUSE === 0) yield;
    const { raw, up } = todo.pop()!;
    const o = c.lookup(raw);
    const mark = o instanceof PDFDict && c.lookup(o.get(N("Type"))) === N("MCR") ? o : null;
    const id = mark ? c.lookup(mark.get(N("MCID"))) : o;
    if (id instanceof PDFNumber) {
      const at = mark?.get(N("Pg")) ?? up?.dict.get(N("Pg"));
      if (!up || !ids.has(id.asNumber()) || String(at) !== here) continue;
      for (const k of SAYS) up.dict.delete(k);
      for (let above = up.up; above && !above.done; above = above.up) {
        above.done = true;
        for (const k of SAYS) {
          const text = c.lookup(above.dict.get(k));
          const spelled = text instanceof PDFString || text instanceof PDFHexString ? bare(text.decodeText()) : "";
          if (k === SAYS[0] || gone.some((g) => spelled.includes(g))) above.dict.delete(k);
        }
      }
    } else if (o instanceof PDFDict && !mark && !seen.has(o)) {
      seen.add(o);
      const tag: Tag = { dict: o, up };
      for (const kid of listOf(doc, o.get(N("K")))) todo.push({ raw: kid, up: tag });
    }
  }
}

/** Champs de formulaire des pages retirées, avec ce qui y était écrit. */
function* trimmedFields(doc: PDFDocument, kept: Kept): Morceaux<void> {
  const c = doc.context;
  const form = c.lookup(doc.catalog.get(N("AcroForm")));
  if (!(form instanceof PDFDict)) return;
  // Double du formulaire entier, réponses comprises, que seul Acrobat lit : il ne sait pas perdre une page.
  form.delete(N("XFA"));
  const tree = yield* pruned(
    doc,
    form.get(N("Fields")),
    "Kids",
    () => undefined,
    // Un champ sans dessin n'est d'aucune page.
    (d) => kept.annots.has(d) || !(d.has(N("Rect")) || c.lookup(d.get(N("Subtype"))) === N("Widget")),
  );
  if (!tree) return void doc.catalog.delete(N("AcroForm"));
  form.set(N("Fields"), c.obj(tree.top));
  if (form.has(N("CO")))
    form.set(N("CO"), c.obj(listOf(doc, form.get(N("CO"))).filter((raw) => tree.live.has(c.lookup(raw)!))));
}

/** Objets que plus rien n'appelle : pdf-lib les réécrirait tels quels. */
export function* swept(doc: PDFDocument): Morceaux<void> {
  const c = doc.context;
  const { Root, Info, Encrypt, ID } = c.trailerInfo;
  const reached = new Set<string>();
  const todo: (PDFObject | undefined)[] = [Root, Info, Encrypt, ID];
  let n = 0;
  while (todo.length) {
    if (++n % (4 * PAUSE) === 0) yield;
    let o = todo.pop();
    if (o instanceof PDFRef) {
      const key = o.toString();
      if (reached.has(key)) continue;
      reached.add(key);
      o = c.lookup(o);
    }
    if (o instanceof PDFStream) o = o.dict;
    if (o instanceof PDFDict) for (const [, v] of o.entries()) todo.push(v);
    else if (o instanceof PDFArray) for (const v of o.asArray()) todo.push(v);
  }
  for (const [ref] of c.enumerateIndirectObjects()) if (!reached.has(ref.toString())) c.delete(ref);
}

/** Tout ce que le document gardait des pages retirées. `removed` : des pages manquent ; sinon, seul l'ancien sommaire part. */
export function* forgotten(doc: PDFDocument, removed: boolean): Morceaux<void> {
  if (removed) {
    const kept = yield* present(doc);
    yield* trimmedTags(doc, kept);
    yield* trimmedFields(doc, kept);
    // Fils d'articles et pages modèles : leurs maillons mènent d'une page à l'autre.
    doc.catalog.delete(N("Threads"));
    for (const page of doc.getPages()) page.node.delete(N("B"));
    const names = doc.context.lookup(doc.catalog.get(N("Names")));
    if (names instanceof PDFDict) for (const k of ["Pages", "Templates"]) names.delete(N(k));
  }
  yield* swept(doc);
}
