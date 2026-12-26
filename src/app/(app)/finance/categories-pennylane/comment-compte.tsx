/** Page Catégories Pennylane : comment ces factures entrent dans le résultat. */
import { Alert } from "@/components/ui/primitives";

export function CommentCestCompte() {
  return (
    <section className="mt-6" aria-label="Comment c'est compté">
      <Alert tone="info" title="Comment ces factures entrent dans le résultat">
        <ul className="list-disc space-y-1 pl-4 text-xs">
          <li>
            Achats alimentaires et boissons : au jour de la facture, sauf si l&apos;établissement a déjà ses factures
            d&apos;achat ou ses inventaires dans ALTAIR (jamais deux fois).
          </li>
          <li>
            Loyer, énergie, assurances, logiciels, honoraires, marketing… : répartis sur le mois de la facture ; ils
            remplacent une charge saisie à la main pour le même poste et la même période (la saisie reste en secours).
          </li>
          <li>
            Personnel : affiché ici mais non ajouté, la masse salariale vient du planning, des pointages et des
            contrats.
          </li>
          <li>
            Les opérations bancaires servent à voir les entrées et sorties par catégorie ; elles ne s&apos;ajoutent pas
            au résultat (les factures y sont déjà).
          </li>
        </ul>
      </Alert>
    </section>
  );
}
