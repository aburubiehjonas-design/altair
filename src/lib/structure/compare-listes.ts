/** Deux listes de réglages comparées par nom (C07-290). Fonction pure. */
export type Element = {
  nom: string;
  valeur: string;
  /** Contenu entier, quand `valeur` ne dit pas tout (points d'une liste). */
  cle?: string;
};

/** Noms cités au plus : au-delà, le nombre suffit. */
const CITES = 6;
const cle = (nom: string) => nom.trim().toLocaleLowerCase("fr").replace(/\s+/g, " ");
const cite = (noms: string[]) =>
  noms.slice(0, CITES).join(", ") + (noms.length > CITES ? ` et ${noms.length - CITES} de plus` : "");

/** « Seulement à Lyon : … », puis chaque nom commun dont la valeur change. Vide : les deux listes sont les mêmes. */
export function compareListes(a: Element[], b: Element[], nomA: string, nomB: string): string[] {
  const range = (l: Element[]) => {
    const m = new Map<string, Element[]>();
    for (const x of l) m.set(cle(x.nom), [...(m.get(cle(x.nom)) ?? []), x]);
    return m;
  };
  const [x, y] = [range(a), range(b)];
  const seuls = (l: Element[], autre: Map<string, Element[]>) =>
    l.filter((e) => !autre.has(cle(e.nom))).map((e) => e.nom);
  const [sa, sb] = [seuls(a, y), seuls(b, x)];
  const dit = (l: Element[]) =>
    l
      .map((e) => e.valeur)
      .sort()
      .join(" ; ");
  const contenu = (l: Element[]) =>
    l
      .map((e) => e.cle ?? e.valeur)
      .sort()
      .join("\n");
  const changes = [...x].flatMap(([k, ea]) => {
    const eb = y.get(k);
    if (!eb || contenu(ea) === contenu(eb)) return [];
    const [da, db] = [dit(ea), dit(eb)];
    return [da === db ? `${ea[0]!.nom} : contenu différent` : `${ea[0]!.nom} : ${da} / ${db}`];
  });
  return [
    ...(sa.length ? [`Seulement à ${nomA} : ${cite(sa)}`] : []),
    ...(sb.length ? [`Seulement à ${nomB} : ${cite(sb)}`] : []),
    ...changes.slice(0, CITES),
    ...(changes.length > CITES ? [`Et ${changes.length - CITES} autres différences`] : []),
  ];
}
