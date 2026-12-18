import { SubNav } from "@/components/shell/sub-nav";

/**
 * Sous-menu « Google » du module Marketing (v0.280). Simplifié en v0.569 (demande du porteur, 18/12/2026) : « Mes notes
 * partout » et « Visible partout » retirés, l'analyse des notes rejoint « Avis », les réponses aux avis et la connexion
 * Google passent dans Réglages (Modules, Connexions).
 */
export function GoogleSubNav() {
  return (
    <SubNav
      label="Sections Google"
      items={[
        { href: "/reputation/fiche", label: "Ma fiche" },
        { href: "/reputation", label: "Avis", exact: true },
        { href: "/reputation/lien", label: "Lien et QR code" },
        { href: "/reputation/actualites", label: "Actualités Google" },
        { href: "/reputation/photos", label: "Mes photos" },
        { href: "/referencement", label: "Référencement", exact: true },
      ]}
    />
  );
}
