/**
 * Actions préparées par ALTAIR Intelligence (v0.100, niveau 2) : textes produits par modèle, sans service d'IA,
 * à partir des chiffres calculés par ALTAIR. Une personne relit, corrige et valide ; rien ne part tout seul.
 */
import { z } from "zod";
import { D, Money, toDecimal, type DecimalInput } from "@/lib/finance";

export type AiActionKind = "negotiation_email" | "price_change";
export type AiActionStatus = "pending" | "sent" | "applied" | "done_manual" | "discarded";

export const AI_ACTION_KIND_LABEL: Record<AiActionKind, string> = { negotiation_email: "E-mail de négociation fournisseur", price_change: "Nouveau prix de vente d'un plat" };
export const AI_ACTION_STATUS_LABEL: Record<AiActionStatus, string> = {
  pending: "À valider", sent: "Envoyé (file Gmail)", applied: "Appliqué à la fiche", done_manual: "Traité hors ALTAIR", discarded: "Écarté",
};

export type NegotiationReason = "hausse" | "offre";

export interface NegotiationInput {
  reason: NegotiationReason;
  supplierName: string;
  contactName: string | null;
  itemName: string;
  unit: string;
  /** Prix au format français, déjà arrondis pour l'affichage. */
  previousPrice?: string | null;
  previousDate?: string | null;
  currentPrice: string;
  currentDate: string;
  risePct?: string | null;
  /** Meilleure offre concurrente, ramenée à la même base (ex. « par kg »). */
  bestOffer?: string | null;
  baseLabel?: string | null;
  /** Quantité achetée sur 12 mois, au format français, avec son unité. */
  yearlyQuantity?: string | null;
  /** Hausse : offre moins chère d'un autre fournisseur, ramenée à la même base (v0.386). Le concurrent n'est jamais nommé. */
  competingOffer?: { price: string; baseLabel: string } | null;
  restaurant: string;
  signature: string;
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Objet et texte d'un e-mail de négociation, sans chiffre inventé : chaque phrase chiffrée n'apparaît que si la donnée existe. */
export function negotiationEmail(i: NegotiationInput): { subject: string; text: string } {
  const hello = i.contactName ? `Bonjour ${i.contactName},` : "Bonjour,";
  const lines: string[] = [hello, ""];
  if (i.reason === "hausse") {
    lines.push(i.previousPrice && i.previousDate
      ? `Nous constatons que le prix de « ${i.itemName} » est passé de ${i.previousPrice} € HT / ${i.unit} (${fr(i.previousDate)}) à ${i.currentPrice} € HT / ${i.unit} (${fr(i.currentDate)})${i.risePct ? `, soit une hausse de ${i.risePct} %` : ""}.`
      : `Nous constatons une hausse du prix de « ${i.itemName} », facturé ${i.currentPrice} € HT / ${i.unit} le ${fr(i.currentDate)}.`);
    if (i.yearlyQuantity) lines.push(`Nous vous en achetons environ ${i.yearlyQuantity} par an.`);
    if (i.competingOffer) lines.push(`Nous disposons par ailleurs d'une offre équivalente à ${i.competingOffer.price} € HT ${i.competingOffer.baseLabel}.`);
    lines.push("", "Pourriez-vous nous indiquer ce qui justifie cette évolution, et nous proposer un retour à l'ancien tarif ou une remise sur nos volumes ?");
  } else {
    lines.push(`Nous vous achetons « ${i.itemName} » à ${i.currentPrice} € HT / ${i.unit} (dernière facture du ${fr(i.currentDate)}).`);
    if (i.bestOffer && i.baseLabel) lines.push(`Nous avons reçu une offre équivalente à ${i.bestOffer} € HT ${i.baseLabel}.`);
    if (i.yearlyQuantity) lines.push(`Nos achats représentent environ ${i.yearlyQuantity} par an.`);
    lines.push("", "Nous souhaitons continuer à travailler avec vous : pouvez-vous nous faire une proposition tarifaire plus proche de cette offre ?");
  }
  lines.push("", "Dans l'attente de votre retour,", "", "Bien cordialement,", i.signature, i.restaurant);
  const subject = i.reason === "hausse" ? `${i.itemName} : évolution de votre tarif` : `${i.itemName} : demande de proposition tarifaire`;
  return { subject: subject.slice(0, 200), text: lines.join("\n") };
}

export const validateActionSchema = z.object({
  to: z.string().trim().toLowerCase().email("Adresse e-mail du fournisseur invalide").max(200),
  subject: z.string().trim().min(3, "Objet trop court").max(200),
  text: z.string().trim().min(20, "Texte trop court").max(8000),
});
export const discardActionSchema = z.object({ reason: z.string().trim().min(3, "Indiquez pourquoi l'action est écartée").max(500) });

/**
 * Prix de vente TTC proposé à partir d'un prix moyen HT cible : HT × (1 + TVA), arrondi aux 10 centimes supérieurs
 * (convention d'affichage de carte retenue par ALTAIR, modifiable avant validation).
 */
export function proposedPriceTtc(priceHt: DecimalInput, vatRate: DecimalInput): Money {
  const ttc = toDecimal(priceHt, "prix HT").times(toDecimal(vatRate, "TVA").plus(1));
  return Money.of(ttc.times(10).toDecimalPlaces(0, D.ROUND_CEIL).div(10));
}

export const priceChangeSchema = z.object({
  priceTtc: z.string().trim().transform((v) => v.replace(/[\s €]/g, "").replace(",", "."))
    .refine((v) => /^\d{1,5}(\.\d{1,2})?$/.test(v) && !/^0+(\.0+)?$/.test(v), "Prix TTC invalide (ex. 18,50)"),
});
