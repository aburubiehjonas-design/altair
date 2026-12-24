import { SubNav } from "@/components/shell/sub-nav";
import { RegisterSubPages } from "@/components/shell/sub-pages";
import { GoogleParentShown } from "./google-parent-shown";
import { GoogleSubGroups } from "./google-sub-groups";
import { AVIS_PAGES, GOOGLE_PAGES, REFERENCEMENT_PAGES } from "./google-pages";

/**
 * Sous-menu « Google » du module Marketing (v0.280). Simplifié en v0.569 (demande du porteur, 18/12/2026) : « Mes notes
 * partout » et « Visible partout » retirés, l'analyse des notes rejoint « Avis », les réponses aux avis et la connexion
 * Google passent dans Réglages (Modules, Connexions). v0.608 : onglet « Réponses automatiques ». v0.677 : « Mots-clés ».
 * v0.697 : « Présence ».
 *
 * Audit Marketing du 21/12/2026 (MKA-05) : 9 entrées à plat devenaient illisibles. La colonne montre 5 entrées ; « Avis »
 * ouvre Réponses automatiques et Lien et QR code, « Référencement » ouvre Mots-clés et Présence (second niveau). Au
 * téléphone, le bouton « Page ▾ » garde la liste complète. Aucune page n'est retirée.
 */
export function GoogleSubNav() {
  return (
    <>
      <SubNav
        label="Sections Google"
        items={[GOOGLE_PAGES[0]!, ...AVIS_PAGES, ...GOOGLE_PAGES.slice(2, 4), ...REFERENCEMENT_PAGES]}
        register={false}
      />
      <RegisterSubPages label="Sections Google" items={GOOGLE_PAGES} />
      <GoogleParentShown items={GOOGLE_PAGES} />
      <GoogleSubGroups />
    </>
  );
}
