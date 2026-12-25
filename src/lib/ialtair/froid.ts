import {
  EQUIPMENT_KINDS,
  RECEPTION_CATEGORIES,
  THRESHOLD_BASIS_LABELS,
  formatRange,
  formatTemperature,
} from "@/lib/haccp/rules";
import type { Definition } from "./savoir";

/**
 * « Quelle température pour la chambre froide ? » : le repère du module HACCP pour cet équipement ou ce produit. Une durée de
 * conservation, elle, dépend de la recette et de l'étiquette : IA.LTAIR n'en donne aucune.
 */
const DEMANDE_REPERE =
  /(?<= |^)(?:quelle (?:est la )?temperature (?:\w+ ){0,3}?(?:pour|faut|doit|dois|garder|conserver|stocker|mettre|regler|servir|tenir)|temperature (?:max\w*|min\w*|ideale|legale|reglementaire|obligatoire|conseillee)|(?:doit|doivent) (?:etre|rester) a (?:combien|quelle temperature))(?= |$)/;
/** Un relevé, un jour ou une adresse : la mesure réelle ou la météo, et non le repère. */
const MESURE =
  /(?<= |^)(?:hier|aujourd|ce matin|ce midi|ce soir|demain|semaine|releve\w*|mesure\w*|dehors|meteo|il fait|fait il|fera|actuel\w*|maintenant|en ce moment)(?= |$)/;

const EQUIPEMENTS: readonly [RegExp, string][] = [
  [/(?<= |^)(?:congelateurs?|congelo)(?= |$)/, "congelateur"],
  [
    /(?<= |^)chambres? (?:froides? )?negatives?(?= |$)|(?<= |^)chambres? froides? negatives?(?= |$)/,
    "chambre_negative",
  ],
  [/(?<= |^)chambres? froides?(?= |$)/, "chambre_positive"],
  [/(?<= |^)(?:frigos?|refrigerateurs?|timbres?)(?= |$)/, "refrigerateur"],
  [/(?<= |^)vitrines?(?= |$)/, "vitrine"],
  [/(?<= |^)saladettes?(?= |$)/, "saladette"],
  [/(?<= |^)(?:bains? maries?|etuves?|maintien (?:au )?chaud|plats? chauds?)(?= |$)/, "maintien_chaud"],
];
const PRODUITS: readonly [RegExp, string][] = [
  [/(?<= |^)(?:viandes? hachees?|steaks? haches?|tartares?)(?= |$)/, "viande_hachee"],
  [/(?<= |^)(?:poissons?|crustaces?|coquillages?|fruits de mer)(?= |$)/, "poisson"],
  [/(?<= |^)(?:volailles?|poulets?|canards?|lapins?)(?= |$)/, "volaille"],
  [/(?<= |^)abats?(?= |$)/, "abats"],
  [/(?<= |^)viandes?(?= |$)/, "viande"],
  [/(?<= |^)(?:plats? (?:cuisines?|prepares?)|preparations?)(?= |$)/, "plat_prepare"],
  [/(?<= |^)surgeles?(?= |$)/, "surgele"],
  [/(?<= |^)glaces?(?= |$)/, "glace"],
];

/** « −18 °C au plus » se lit mieux que « ≤ −18 °C ». */
const plage = (min: string | null, max: string | null) =>
  min === null && max !== null ? `${formatTemperature(max)} au plus` : formatRange(min, max);

const PLAT_TEMOIN: Definition = {
  titre: "Plats témoins",
  texte:
    "En restauration collective (cantine, crèche, maison de retraite), un échantillon de chaque plat se garde au froid au moins 5 jours après le dernier service. Un restaurant ouvert au public n'y est pas obligé, sauf si votre plan de maîtrise sanitaire le prévoit. Source : arrêté du 21 décembre 2009, annexe IV.",
};

export function temperatureConseillee(texte: string): Definition | null {
  if (/(?<= |^)(?:plats?|echantillons?|repas) temoins?(?= |$)/.test(texte)) return PLAT_TEMOIN;
  if (!DEMANDE_REPERE.test(texte) || MESURE.test(texte)) return null;
  const produit = PRODUITS.find(([mots]) => mots.test(texte));
  const p = produit && RECEPTION_CATEGORIES.find((c) => c.code === produit[1]);
  if (p?.max && p.basis)
    return {
      titre: "Température à respecter",
      texte: `${p.label} : ${plage(null, p.max)}. Source : ${THRESHOLD_BASIS_LABELS[p.basis]}. L'étiquette du fabricant et votre plan de maîtrise sanitaire passent avant.`,
      page: { href: "/haccp/temperatures", label: "Voir les températures" },
    };
  const equipement = EQUIPEMENTS.find(([mots]) => mots.test(texte));
  const e = equipement && EQUIPMENT_KINDS.find((k) => k.code === equipement[1]);
  if (!e) return null;
  // « Chambre froide » sans autre mot : les deux existent.
  const autre =
    e.code === "chambre_positive" && !/positive/.test(texte)
      ? EQUIPMENT_KINDS.find((k) => k.code === "chambre_negative")
      : undefined;
  return {
    titre: "Température à respecter",
    texte: `${e.label} : ${plage(e.min, e.max)}.${autre ? ` ${autre.label} : ${plage(autre.min, autre.max)}.` : ""} C'est le réglage de départ d'ALTAIR : votre plan de maîtrise sanitaire passe avant.${e.max && e.code !== "congelateur" ? " Viande hachée et poisson frais : 2 °C au plus." : ""}`,
    page: { href: "/haccp/temperatures", label: "Voir les températures" },
  };
}
