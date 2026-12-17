import { SubNav } from "@/components/shell/sub-nav";

/** Sous-menu « Google » du module Marketing (v0.280) : avis, réponses, actualités, référencement et connexion. */
export function GoogleSubNav() {
  return (
    <SubNav
      label="Sections Google"
      items={[
        { href: "/reputation/fiche", label: "Ma fiche" },
        { href: "/reputation", label: "Avis", exact: true },
        { href: "/reputation/partout", label: "Mes notes partout" },
        { href: "/reputation/analyse", label: "Analyse" },
        { href: "/reputation/reponses", label: "Règles de réponses" },
        { href: "/reputation/lien", label: "Lien et QR code" },
        { href: "/reputation/actualites", label: "Actualités Google" },
        { href: "/reputation/photos", label: "Mes photos" },
        { href: "/referencement", label: "Référencement", exact: true },
        { href: "/referencement/partout", label: "Visible partout" },
        { href: "/reputation/google", label: "Connexion Google" },
      ]}
    />
  );
}
