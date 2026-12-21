import type { SubPage } from "@/components/shell/sub-pages";

/** Groupe « Avis » du sous-menu Google (second niveau sous « Avis »). */
export const AVIS_PAGES: SubPage[] = [
  { href: "/reputation", label: "Tous les avis", exact: true },
  { href: "/reputation/reponses", label: "Réponses automatiques" },
  { href: "/reputation/lien", label: "Lien et QR code" },
];

/** Groupe « Référencement » du sous-menu Google (second niveau sous « Référencement »). */
export const REFERENCEMENT_PAGES: SubPage[] = [
  { href: "/referencement", label: "Fiche et annuaires", exact: true },
  { href: "/referencement/mots-cles", label: "Mots-clés" },
  { href: "/referencement/presence", label: "Présence" },
];

/** Premier niveau du sous-menu Google (colonne de gauche). */
export const GOOGLE_PAGES: SubPage[] = [
  { href: "/reputation/fiche", label: "Ma fiche" },
  { href: "/reputation", label: "Avis", exact: true, match: ["/reputation/reponses", "/reputation/lien"] },
  { href: "/reputation/actualites", label: "Actualités Google" },
  { href: "/reputation/photos", label: "Mes photos" },
  { href: "/referencement", label: "Référencement" },
];
