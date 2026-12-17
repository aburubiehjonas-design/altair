/**
 * Le « pourquoi » de chaque tâche HACCP, comme l'expliquerait un formateur en hygiène (v0.383, lot A) :
 * une phrase courte pour comprendre, et les gestes si ça ne va pas (Jonas : pas de grosses phrases). Textes fixes, sans IA.
 * Repères : arrêté du 21 décembre 2009 (températures de conservation), règlement (CE) n° 852/2004 (hygiène).
 */
export type WhyText = { why: string; ifWrong: { label: string; steps: string[] } };

const FRIDGE: WhyText = {
  why: "Au-dessus de 4 °C, les microbes se multiplient.",
  ifWrong: {
    label: "Trop chaud ?",
    steps: [
      "Remesurer dans 15 min, porte fermée.",
      "Toujours trop chaud : produits dans un autre frigo.",
      "Prévenir le responsable.",
    ],
  },
};

const FREEZER: WhyText = {
  why: "À −18 °C ou moins, les microbes ne se développent plus.",
  ifWrong: {
    label: "Au-dessus de −18 °C ?",
    steps: [
      "Remesurer dans 15 min, porte fermée.",
      "Au-dessus de −15 °C : produits dans un autre congélateur.",
      "Produit décongelé : ne jamais recongeler. Prévenir le responsable.",
    ],
  },
};

const HOT: WhyText = {
  why: "Sous 63 °C, les microbes repartent.",
  ifWrong: {
    label: "Sous 63 °C ?",
    steps: ["Remonter vite à 63 °C.", "Resté tiède longtemps : ne pas servir, prévenir le responsable."],
  },
};

const MIXED: WhyText = {
  why: "Frigo : 0 à 4 °C. Congélateur : −18 °C ou moins.",
  ifWrong: {
    label: "Hors plage ?",
    steps: [
      "Remesurer dans 15 min, porte fermée.",
      "Toujours hors plage : produits dans un autre appareil.",
      "Prévenir le responsable.",
    ],
  },
};

const CLEANING: WhyText = {
  why: "Propre à l'œil ne veut pas dire sans microbes : bien doser le produit.",
  ifWrong: {
    label: "Impossible à faire ?",
    steps: ["Prévenir le responsable.", "Le faire plus tard dans la journée."],
  },
};

const CHECKLIST: WhyText = {
  why: "Pour ne rien oublier à l'ouverture et à la fermeture.",
  ifWrong: {
    label: "Un point ne va pas ?",
    steps: ["Répondre « Non » et écrire ce qui ne va pas.", "Prévenir le responsable."],
  },
};

const RECEPTION: WhyText = {
  why: "Après la livraison, il est trop tard pour refuser.",
  ifWrong: {
    label: "Livraison pas bonne ?",
    steps: ["Frais > 4 °C (poisson, haché > 2 °C) ou surgelé > −15 °C : refuser.", "Photo + « Non conforme »."],
  },
};

const COLD_KINDS = new Set(["refrigerateur", "chambre_positive", "vitrine", "saladette", "cellule"]);
const FROZEN_KINDS = new Set(["congelateur", "chambre_negative"]);

export function whyFor(
  kind: "releve" | "nettoyage" | "liste" | "reception",
  equipmentKinds: readonly string[] = [],
): WhyText {
  if (kind === "nettoyage") return CLEANING;
  if (kind === "liste") return CHECKLIST;
  if (kind === "reception") return RECEPTION;
  const k = new Set(equipmentKinds);
  if (k.size && [...k].every((x) => COLD_KINDS.has(x))) return FRIDGE;
  if (k.size && [...k].every((x) => FROZEN_KINDS.has(x))) return FREEZER;
  if (k.size && [...k].every((x) => x === "maintien_chaud")) return HOT;
  return MIXED;
}
