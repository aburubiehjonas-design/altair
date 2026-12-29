/**
 * Onglet « Documents » (v0.211) : tous les documents du salarié dans un tableau (filtre par type, recherche), signature,
 * « Ajouter un document » → Générer (modèles ALTAIR remplis avec la fiche) ou Importer ; bulletins de paie à part ; dossier numérique.
 */

import { Alert } from "@/components/ui/primitives";
import { type EntreeDocuments, lireDocuments } from "./documents-donnees";
import { ArretsAPoser } from "./documents-arrets";
import { ListeDocuments } from "./documents-liste";
import { Bulletins, DossierNumerique, SignaturesPlanning } from "./documents-suite";
import { FenetreGenerer, FenetreImporter } from "./documents-fenetres";

export async function DocumentsTab(entree: EntreeDocuments) {
  const { sp } = entree;
  const v = await lireDocuments(entree);
  return (
    <div className="space-y-6">
      {sp.ok === "genere" && <Alert tone="success" title="Document généré et rangé dans les documents du salarié." />}
      {sp.signature === "envoyee" && (
        <Alert tone="success" title="Document envoyé pour signature : le salarié a reçu le lien par e-mail." />
      )}

      <ArretsAPoser v={v} />
      <ListeDocuments v={v} />
      <SignaturesPlanning v={v} />
      <Bulletins v={v} />
      <DossierNumerique v={v} />
      <FenetreGenerer v={v} />
      <FenetreImporter v={v} />
    </div>
  );
}
