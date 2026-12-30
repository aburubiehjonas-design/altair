/** Onglet « Contrats » de la fiche salarié (v0.211) : contrat en cours et ses actions, historique, mutuelle, indemnités de transport. */

import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { type EntreeContrats, lireContrats } from "./contrats-donnees";
import { ContratEnCours } from "./contrats-en-cours";
import { HistoriqueContrats } from "./contrats-historique";
import { Mutuelle, Transport } from "./contrats-mutuelle";
import { FenetreChangement } from "./contrats-changement";
import { DetailContrat, FenetreFin, FenetresAjout, FenetresSaisie } from "./contrats-fenetres";

export async function ContratsTab(entree: EntreeContrats) {
  const { sp } = entree;
  const v = await lireContrats(entree);
  const flash =
    sp.ok === "corrige"
      ? "Contrat corrigé. L'ancienne et la nouvelle saisie sont inscrites au journal."
      : sp.ok === "supprime"
        ? "Contrat supprimé. La saisie supprimée reste au journal."
        : sp.ok === "rectifie"
          ? "Contrat rectifié. L'ancienne et la nouvelle version sont inscrites au journal."
          : sp.ok === "mutuelle"
            ? "Mutuelle enregistrée."
            : sp.ok === "transport"
              ? "Indemnité de transport enregistrée."
              : sp.ok === "reembauche"
                ? `Contrat enregistré : le salarié est de nouveau dans les effectifs.${sp.acces === "rouvert" ? " Son accès à Mon planning est rouvert." : ""}`
                : null;
  return (
    <div className="space-y-6">
      {flash && <Alert tone="success" title={flash} />}
      {flash && sp.signature === "annulee" && (
        <Alert tone="warning" title="La demande de signature en cours est annulée">
          Le document envoyé au salarié ne correspond plus au contrat. Renvoyez-le à signer depuis l&apos;onglet
          Documents.
        </Alert>
      )}
      {sp.ok === "reembauche" && sp.acces === "a-rouvrir" && (
        <Alert tone="warning" title="Son accès à ALTAIR est à rouvrir">
          Il a été retiré à son départ : sans lui, ce salarié ne voit pas son planning sur son téléphone.{" "}
          <Link href={`/equipe/${entree.employee.id}?onglet=acces`} className="font-semibold underline">
            Ouvrir l&apos;onglet Accès
          </Link>
        </Alert>
      )}
      <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-fg">Contrats</h2>

      <ContratEnCours v={v} />
      <HistoriqueContrats v={v} />
      <Mutuelle v={v} />
      <Transport v={v} />
      <DetailContrat v={v} />
      <FenetreChangement v={v} />
      <FenetresSaisie v={v} />
      <FenetreFin v={v} />
      <FenetresAjout v={v} />
    </div>
  );
}
