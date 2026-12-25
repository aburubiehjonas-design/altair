/** Un rappel tel que le bandeau rouge le montre. */
type Rappel = { label: string; brand?: string | null; strength: string; publishedAt: Date };

const GRAVITE: Record<string, number> = { a_verifier: 2, probable: 1 };
const gravite = (r: Rappel) => GRAVITE[r.strength] ?? 0;

/**
 * Le même produit rappelé plusieurs fois tient sur une ligne, au degré le plus grave et à la date la plus récente ; les
 * produits à ne pas servir passent devant ceux à vérifier. Le titre compte donc des produits, comme la liste.
 */
export function regrouperRappels<T extends Rappel>(alerts: readonly T[]): (T & { rappels: number })[] {
  const parProduit = new Map<string, T & { rappels: number }>();
  for (const a of alerts) {
    const cle = `${a.label}|${a.brand ?? ""}`.toLowerCase();
    const vu = parProduit.get(cle);
    if (!vu) {
      parProduit.set(cle, { ...a, rappels: 1 });
      continue;
    }
    const pire = gravite(a) < gravite(vu) ? a : vu;
    const date = new Date(a.publishedAt) > new Date(vu.publishedAt) ? a.publishedAt : vu.publishedAt;
    parProduit.set(cle, { ...pire, publishedAt: date, rappels: vu.rappels + 1 });
  }
  return [...parProduit.values()].sort(
    (x, y) => gravite(x) - gravite(y) || +new Date(y.publishedAt) - +new Date(x.publishedAt),
  );
}
