import { type OrderLinePrice } from "@/lib/services/purchasing/orders";

/** Petits formats du bon de commande (sortis de page.tsx, ARC-03, v0.621). */
export const tomorrow = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
export const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export const frDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** Infobulle de la source du prix prérempli (K-122). */
export function priceHint(p: OrderLinePrice | null, unit: string): string | null {
  if (!p) return null;
  if (p.source === "offre") {
    const o = p.offer;
    return `Prix de l'offre ${p.supplier}${p.date ? ` du ${frDate(p.date)}` : ""}${o?.supplierRef ? ` (réf. ${o.supplierRef})` : ""}${o?.label ? ` — ${o.label}` : ""}, par ${unit}${o && o.count > 1 ? ` ; ${o.count} offres actives, retenue : référence de la fiche produit, sinon la plus récente` : ""}`;
  }
  if (p.source === "catalogue") return `Prix catalogue de la fiche produit${p.date ? ` (${frDate(p.date)})` : ""}`;
  if (p.source === "transfert")
    return `Dernier prix connu : transfert entre établissements${p.date ? ` du ${frDate(p.date)}` : ""}`;
  return `Dernier prix payé${p.date ? ` le ${frDate(p.date)}` : ""}${p.supplier ? `, fournisseur ${p.supplier}` : ""} (${p.source === "reception" ? "réception" : p.source === "pennylane" ? "facture Pennylane" : "facture"})`;
}
