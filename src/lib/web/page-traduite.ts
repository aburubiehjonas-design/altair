/**
 * Page traduite par le navigateur (Chrome, Edge, Google Traduction : salariés non francophones), audit du 23/12, tour 25.
 *
 * La traduction remplace chaque texte par une balise <font>. React garde l'ancien texte en mémoire : en voulant le retirer,
 * il levait une erreur (page d'erreur d'ALTAIR) ; en voulant le changer, il écrivait dans un texte sorti de la page, donc
 * une quantité ou un total restait affiché à son ancienne valeur. Ici, on retient quel <font> a remplacé quel texte.
 * Tant qu'aucune traduction n'est vue, rien ne change : une vraie erreur de React reste visible.
 */
export function followTranslation(win: Window & typeof globalThis): void {
  const { document: doc, Node, CharacterData, MutationObserver } = win;
  const swapped = new WeakMap<Node, Element>();
  let translated = false;
  const isFont = (n: Node | null | undefined): n is Element => n?.nodeName === "FONT";

  new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.removedNodes) {
        if (n.nodeType !== Node.TEXT_NODE || n.parentNode) continue;
        const font = [...r.addedNodes, r.previousSibling, r.nextSibling].find(isFont);
        if (!font) continue;
        swapped.set(n, font);
        translated = true;
      }
  }).observe(doc.documentElement, { childList: true, subtree: true });

  /** Ce qui représente `n` directement sous `parent` dans la page traduite. */
  const standIn = (parent: Node, n: Node): Node | null => {
    let at: Node | null = n.parentNode ? n : (swapped.get(n) ?? null);
    while (at && at.parentNode !== parent) at = at.parentNode;
    return at;
  };

  const proto = Node.prototype;
  const removeChild = proto.removeChild;
  const insertBefore = proto.insertBefore;
  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (!translated || child.parentNode === this) return removeChild.call(this, child) as T;
    const font = swapped.get(child);
    if (font?.parentNode) removeChild.call(font.parentNode, font);
    else if (child.parentNode) removeChild.call(child.parentNode, child);
    return child;
  };
  proto.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    const at = translated && ref && ref.parentNode !== this ? standIn(this, ref) : ref;
    return insertBefore.call(this, node, at) as T;
  };

  const value = Object.getOwnPropertyDescriptor(proto, "nodeValue");
  if (!value?.set || !value.get) return;
  const { get, set } = value;
  Object.defineProperty(CharacterData.prototype, "nodeValue", {
    configurable: true,
    enumerable: true,
    get,
    set(this: CharacterData, v: string | null) {
      const font = translated && !this.parentNode ? swapped.get(this) : undefined;
      if (font?.parentNode) {
        // Le texte d'origine reprend sa place avec sa nouvelle valeur ; le navigateur le retraduit s'il le souhaite.
        font.parentNode.replaceChild(this, font);
        swapped.delete(this);
      }
      set.call(this, v);
    },
  });
}
