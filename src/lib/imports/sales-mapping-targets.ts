/** Colonnes cibles de l'import assisté (sans dépendance serveur : utilisables dans le formulaire). */
export const MAPPING_TARGETS = [
  { key: "date", label: "Date de vente", hint: "Obligatoire (ou « Date et heure »)." },
  {
    key: "date_heure",
    label: "Date et heure (une seule colonne)",
    hint: "Ex. 02/11/2026 12:31 : remplace « Date » et « Heure ».",
  },
  { key: "heure", label: "Heure", hint: "Ventes par heure et par service." },
  { key: "reference", label: "Numéro de ticket", hint: "Obligatoire : identique sur toutes les lignes d'un ticket." },
  { key: "ligne", label: "Numéro de ligne", hint: "" },
  { key: "produit", label: "Produit (article)", hint: "" },
  { key: "code_article", label: "Code article", hint: "" },
  { key: "categorie", label: "Catégorie / famille", hint: "" },
  { key: "quantite", label: "Quantité", hint: "" },
  {
    key: "montant_ttc",
    label: "Montant TTC",
    hint: "Obligatoire : total de la ligne, ou prix unitaire (voir ci-dessous).",
  },
  { key: "montant_ht", label: "Montant HT (contrôle)", hint: "" },
  { key: "taux_tva", label: "Taux de TVA", hint: "Obligatoire, sauf taux unique choisi ci-dessous." },
  { key: "remise_ttc", label: "Remise TTC", hint: "" },
  { key: "offert_ttc", label: "Offert TTC", hint: "" },
  { key: "couverts", label: "Couverts", hint: "" },
  { key: "serveur", label: "Serveur / vendeur", hint: "" },
  { key: "table", label: "Table", hint: "" },
  { key: "service", label: "Service", hint: "" },
  { key: "canal", label: "Canal (sur place, emporter…)", hint: "" },
  { key: "mode_paiement", label: "Mode de paiement", hint: "" },
] as const;
export type MappingTarget = (typeof MAPPING_TARGETS)[number]["key"];

export interface SalesMapping {
  /** Colonne ALTAIR → en-tête du fichier (texte exact). */
  columns: Partial<Record<MappingTarget, string>>;
  /** « line_total » : le montant est le total de la ligne ; « unit_price » : prix unitaire × quantité. */
  amountMode: "line_total" | "unit_price";
  /** Taux appliqué à toutes les lignes quand le fichier n'a pas de colonne TVA (choix explicite, tracé). */
  fixedVatRate: string | null;
}

export const VAT_RATES = ["20", "10", "5.5", "2.1", "0"] as const;
