import { SubNav } from "@/components/shell/sub-nav";

/**
 * Sous-menu « Google » du module Marketing (v0.280). Simplifié en v0.569 (demande du porteur, 18/12/2026) : « Mes notes
 * partout » et « Visible partout » retirés, l'analyse des notes rejoint « Avis », les réponses aux avis et la connexion
 * Google passent dans Réglages (Modules, Connexions). v0.608 (demande du porteur du 19/12/2026, « je n'ai plus la partie où
 * je pouvais mettre mes réponses avis et mettre automatique ») : onglet « Réponses automatiques » vers cette page de Réglages.
 * v0.697 : onglet « Présence » (infos exactes sur Google, Facebook et les autres sites, alertes, copie entre établissements).
 * v0.677 : onglet « Mots-clés » (plan de mots-clés local, suivi des recherches Google, score SEO local).
 */
export function GoogleSubNav() {
  return (
    <SubNav
      label="Sections Google"
      items={[
        { href: "/reputation/fiche", label: "Ma fiche" },
        { href: "/reputation", label: "Avis", exact: true },
        { href: "/reputation/reponses", label: "Réponses automatiques" },
        { href: "/reputation/lien", label: "Lien et QR code" },
        { href: "/reputation/actualites", label: "Actualités Google" },
        { href: "/reputation/photos", label: "Mes photos" },
        { href: "/referencement", label: "Référencement", exact: true },
        { href: "/referencement/mots-cles", label: "Mots-clés" },
        { href: "/referencement/presence", label: "Présence" },
      ]}
    />
  );
}
