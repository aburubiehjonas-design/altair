/** « hausse » : le même fournisseur a augmenté son prix. « changement » : les deux prix viennent de fournisseurs différents. */
export type NegotiationReason = "hausse" | "changement";

export interface NegotiationInput {
  reason: NegotiationReason;
  contactName: string | null;
  itemName: string;
  unit: string;
  /** Prix au format français, déjà arrondis pour l'affichage. */
  previousPrice?: string | null;
  previousDate?: string | null;
  currentPrice: string;
  currentDate: string;
  risePct?: string | null;
  /** Quantité achetée sur 12 mois, au format français, avec son unité. */
  yearlyQuantity?: string | null;
  /** Hausse : offre moins chère d'un autre fournisseur, ramenée à la même base (v0.397). Le concurrent n'est jamais nommé. */
  competingOffer?: { price: string; baseLabel: string } | null;
  restaurant: string;
  signature: string;
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Objet et texte d'un e-mail de négociation, sans chiffre inventé : chaque phrase chiffrée n'apparaît que si la donnée existe. */
export function negotiationEmail(i: NegotiationInput): { subject: string; text: string } {
  const hello = i.contactName ? `Bonjour ${i.contactName},` : "Bonjour,";
  const lines: string[] = [hello, ""];
  const common = () => {
    // Quantité de tous les fournisseurs réunis : ne jamais écrire « nous vous en achetons ».
    if (i.yearlyQuantity) lines.push(`Nous en achetons environ ${i.yearlyQuantity} par an.`);
    if (i.competingOffer)
      lines.push(
        `Nous disposons par ailleurs d'une offre équivalente à ${i.competingOffer.price} € HT ${i.competingOffer.baseLabel}.`,
      );
  };
  if (i.reason === "hausse") {
    lines.push(
      i.previousPrice && i.previousDate
        ? `Nous constatons que le prix de « ${i.itemName} » est passé de ${i.previousPrice} € HT / ${i.unit} (${fr(i.previousDate)}) à ${i.currentPrice} € HT / ${i.unit} (${fr(i.currentDate)})${i.risePct ? `, soit une hausse de ${i.risePct} %` : ""}.`
        : `Nous constatons une hausse du prix de « ${i.itemName} », facturé ${i.currentPrice} € HT / ${i.unit} le ${fr(i.currentDate)}.`,
    );
    common();
    lines.push(
      "",
      "Pourriez-vous nous indiquer ce qui justifie cette évolution, et nous proposer un retour à l'ancien tarif ou une remise sur nos volumes ?",
    );
  } else {
    // Ce fournisseur n'a rien augmenté : lui reprocher une hausse serait faux (C03-148).
    lines.push(
      `Votre prix pour « ${i.itemName} » est de ${i.currentPrice} € HT / ${i.unit} (${fr(i.currentDate)}).`,
      ...(i.previousPrice && i.previousDate
        ? [`Notre précédent prix d'achat était de ${i.previousPrice} € HT / ${i.unit} (${fr(i.previousDate)}).`]
        : []),
    );
    common();
    lines.push("", "Pouvez-vous nous faire une proposition tarifaire plus proche de ce prix ?");
  }
  lines.push("", "Dans l'attente de votre retour,", "", "Bien cordialement,", i.signature, i.restaurant);
  const subject =
    i.reason === "hausse"
      ? `${i.itemName} : évolution de votre tarif`
      : `${i.itemName} : demande de proposition tarifaire`;
  return { subject: subject.slice(0, 200), text: lines.join("\n") };
}
