/**
 * Fichier de l'archive complète d'ALTAIR déposé dans un de nos imports (C07-244). Ses titres portent le nom technique entre
 * parenthèses, « prénom (first_name) », et ses valeurs sont écrites comme en base : nos propres imports le refusaient.
 */
const TECHNIQUE = / \(([a-z0-9_]+)\)$/;
const SORTIES = ["archived_at", "deleted_at", "anonymized_at"];
const JOURS = ["", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

/**
 * Titres et valeurs remis comme dans un tableau ordinaire ; tout autre fichier est rendu tel quel. Une fiche archivée,
 * supprimée ou anonymisée est vidée : elle ne revient pas en service, et les numéros de ligne restent ceux du fichier.
 */
export function depuisArchiveAltair(rows: string[][]): string[][] {
  const head = rows[0];
  if (head?.[0] !== "identifiant (id)") return rows;
  const col = head.map((h) => TECHNIQUE.exec(h)?.[1] ?? h);
  const sorties = SORTIES.map((c) => col.indexOf(c)).filter((i) => i >= 0);
  const commande = col.indexOf("order_email");
  const valeur = (r: string[], v: string, i: number) => {
    // Les bons de commande partent à l'adresse de commande, pas à celle du contact.
    if (col[i] === "email") return r[commande] || v;
    if (col[i] === "delivery_days") return v.replace(/[{}]/g, "").replace(/\d/g, (d) => JOURS[Number(d)] ?? d);
    // « 150,0000 » : les zéros de la base, jamais un chiffre utile.
    return v.replace(/^(-?\d+,\d{2})0+$/, "$1");
  };
  return rows.map((r, n) => {
    if (n === 0)
      return r.map((h, i) => (col[i] === "delivery_fee_fixed" ? "Frais de livraison" : h.replace(TECHNIQUE, "")));
    return sorties.some((i) => r[i]) ? r.map(() => "") : r.map((v, i) => valeur(r, v, i));
  });
}
