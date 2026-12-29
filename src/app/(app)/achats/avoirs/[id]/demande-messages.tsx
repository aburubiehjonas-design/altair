/** Demande d'avoir : réponse à la dernière action et alertes. */
import { claimsNotBilled } from "@/lib/services/finance/credit-requests-propositions";
import { Money, formatEUR } from "@/lib/finance";
import { Alert } from "@/components/ui/primitives";
import { AlreadyCounted } from "@/components/purchasing/already-counted";
import { type Demande, type Photos } from "./demande-commun";

export function NonFacture({
  notBilled,
  remainingHt,
}: {
  notBilled: NonNullable<Awaited<ReturnType<typeof claimsNotBilled>>>;
  remainingHt: Money;
}) {
  return (
    <div className="mb-4" data-credit-not-billed>
      <Alert tone="warning" title={`La facture ne compte pas ${formatEUR(notBilled.amountHt)} HT de cette demande.`}>
        {notBilled.labels.join(", ")} : rien n&apos;a été payé en trop.{" "}
        {notBilled.all
          ? "Vérifiez la facture, puis annulez la demande."
          : `Attendez un avoir de ${formatEUR(remainingHt.sub(notBilled.amountHt))} HT seulement.`}
      </Alert>
    </div>
  );
}

export function MessagesDemande({
  r,
  ok,
  compte,
  sendable,
  photos,
}: {
  r: Demande["req"];
  ok: string | undefined;
  compte: string | undefined;
  sendable: boolean;
  photos: Photos;
}) {
  return (
    <>
      {ok === "auto" && <AlreadyCounted on={compte} />}
      {ok === "auto" && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Écart à la livraison : demande ${r.number} créée automatiquement (${Money.of(r.totalHt).toFixed().replace(".", ",")} € HT).`}
          >
            {sendable
              ? "Vérifiez les lignes puis envoyez-la au fournisseur d'un clic."
              : "Vérifiez les lignes. Ce fournisseur n'a pas d'e-mail dans sa fiche : transmettez-la-lui vous-même, puis marquez-la comme envoyée."}
          </Alert>
        </div>
      )}
      {ok === "envoyee" && (
        <div className="mb-4">
          <Alert tone="success" title={`Demande ${r.number} envoyée au fournisseur.`}>
            L&apos;e-mail part de la boîte d&apos;envoi du restaurant
            {photos.length ? ", avec la photo du bon de livraison" : ""}.
          </Alert>
        </div>
      )}
      {ok === "sans_boite" && (
        <div className="mb-4">
          <Alert tone="danger" title="Aucune boîte d'envoi active pour le restaurant.">
            À relier sur le site ALTAIR (Connexions, Boîte Gmail d&apos;envoi), ou utilisez l&apos;e-mail prérempli.
          </Alert>
        </div>
      )}
      {ok === "limite_envoi" && (
        <div className="mb-4">
          <Alert tone="danger" title="Limite d'envoi d'e-mails atteinte.">
            Réessayez plus tard, ou utilisez l&apos;e-mail prérempli.
          </Alert>
        </div>
      )}
      {(ok === "sans_adresse" || ok === "adresse_invalide") && (
        <div className="mb-4">
          <Alert tone="danger" title="Pas d'adresse e-mail valide sur la fiche du fournisseur.">
            Ajoutez-la sur sa fiche, ou utilisez le document imprimable.
          </Alert>
        </div>
      )}
      {ok === "erreur" && (
        <div className="mb-4">
          <Alert tone="danger" title="L'envoi n'a pas pu partir : rechargez la page et réessayez." />
        </div>
      )}
      {ok === "creee" && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Demande ${r.number} créée : ${Money.of(r.totalHt).toFixed().replace(".", ",")} € HT.`}
          >
            Transmettez-la au fournisseur (e-mail prérempli ou document imprimable), puis indiquez qu&apos;elle est
            envoyée.
          </Alert>
        </div>
      )}
    </>
  );
}
