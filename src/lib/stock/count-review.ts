import { D } from "@/lib/finance";
import { unitCount } from "@/lib/format/quantite";

/** Compté au moins trois fois ce qui pouvait rester : presque toujours une faute (100 pour 10, un colis pour une pièce). */
const TOO_MANY = 3;

type Counted = {
  name: string;
  unit: string;
  /** Quantité comptée ; null = non compté. */
  total: D | null;
  /** Stock théorique (inventaire précédent + entrées − pertes) : le plus qu'il puisse rester. */
  theoretical: string | null;
};

/** Produits comptés bien au-dessus du maximum possible, les plus éloignés d'abord. */
export function unlikelyCounts(rows: readonly Counted[]) {
  return rows
    .flatMap((r) => {
      if (!r.total || r.theoretical === null) return [];
      const max = new D(r.theoretical);
      return max.gt(0) && r.total.gte(max.times(TOO_MANY)) ? [{ ...r, total: r.total, times: r.total.div(max) }] : [];
    })
    .sort((a, b) => b.times.comparedTo(a.times));
}

/** Question posée avant de valider un inventaire : la validation ne se défait pas. */
export function countReview(rows: readonly Counted[]): string {
  const counted = rows.filter((r) => r.total !== null).length;
  const left = rows.length - counted;
  const odd = unlikelyCounts(rows);
  const parts = ["Valider cet inventaire ?"];
  if (odd.length)
    parts.push(
      `À vérifier d'abord : ${odd
        .slice(0, 3)
        .map(
          (r) => `${r.name}, ${unitCount(r.total, r.unit)} comptés pour ${unitCount(r.theoretical!, r.unit)} au plus`,
        )
        .join(" ; ")}${odd.length > 3 ? ` ; et ${odd.length - 3} autre${odd.length > 4 ? "s" : ""}` : ""}.`,
    );
  if (left)
    parts.push(
      left > 1
        ? `${left} produits non comptés n'auront plus de stock connu, sauf s'ils étaient déjà épuisés.`
        : "Un produit non compté n'aura plus de stock connu, sauf s'il était déjà épuisé.",
    );
  parts.push("Les quantités ne pourront plus être corrigées ensuite.");
  return parts.join(" ");
}
