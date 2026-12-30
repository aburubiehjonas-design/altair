/** Réservations, étape 2 : bouton « Réserver » de la fiche Google. */
import { LienIci } from "@/components/ui/lien-ici";
import { getGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { BOOKING_TARGETS } from "@/lib/reservations/channels";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge } from "@/components/ui/primitives";
import { small } from "./commun";
import { googleButtonAction, removeGoogleButtonAction } from "./actions";

/** Lu en direct chez Google : à placer dans un `Suspense`. */
export async function GoogleButtonState({
  read,
  establishmentId,
  canPlace,
  ready,
}: {
  read: () => ReturnType<typeof getGoogleButton>;
  establishmentId: string;
  canPlace: boolean;
  ready: boolean;
}) {
  const button = await read();
  return (
    <>
      {button.google === "non_relie" ? (
        <Alert tone="info" title="Fiche Google pas encore reliée">
          <LienIci href="/administration/connexions" className="text-accent underline">
            Reliez votre fiche Google
          </LienIci>
          , puis revenez ici : un clic suffit pour poser le bouton.
        </Alert>
      ) : (
        <>
          {button.error && (
            <div className="mb-3">
              <Alert tone="warning" title="Google ne répond pas">
                {button.error}
              </Alert>
            </div>
          )}
          {button.placed && !button.leadsTo ? (
            <div className="mb-3">
              <Alert tone="warning" title="Bouton posé, mais page de réservation fermée">
                Un client qui appuie sur «&nbsp;Réserver&nbsp;» depuis Google ne peut pas réserver. Rouvrez votre page
                (étape 1)
                {canPlace ? " ou retirez le bouton" : ""}.
              </Alert>
            </div>
          ) : button.placed ? (
            <p className="mb-3 text-sm">
              <Badge tone="success">Posé</Badge> Votre fiche Google mène à{" "}
              {button.leadsTo === "altair"
                ? "votre page ALTAIR"
                : `votre page ${BOOKING_TARGETS.find((t) => t.code === button.leadsTo)?.label}`}
              .
            </p>
          ) : button.error ? (
            <p className="mb-3 text-sm text-muted">
              ALTAIR ne sait pas si le bouton est posé tant que Google ne répond pas : rechargez la page plus tard.
            </p>
          ) : (
            <p className="mb-3 text-sm text-muted">
              {canPlace
                ? "Pas encore posé : un clic et le bouton « Réserver une table » de votre fiche mène à votre page ALTAIR."
                : "Pas encore posé : une personne qui gère les réservations et la fiche Google peut le faire ici."}
            </p>
          )}
          {button.links.filter((l) => l.uri !== button.ours).length > 0 && (
            <div className="mb-3 text-xs text-muted">
              <p className="mb-1">Autres liens de réservation sur votre fiche :</p>
              <ul className="space-y-0.5">
                {button.links
                  .filter((l) => l.uri !== button.ours)
                  .map((l) => (
                    <li key={l.name} className="break-all">
                      {l.provider === "plateforme" ? "Plateforme" : "Votre lien"} · {l.uri}
                      {l.preferred ? " (affiché en premier)" : ""}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {canPlace &&
            !button.placed &&
            !button.error &&
            (ready ? (
              <ActionForm
                action={googleButtonAction}
                hidden={{ establishmentId: establishmentId }}
                submit="Poser le bouton sur Google"
                pending="Envoi à Google…"
              />
            ) : (
              <p className="text-sm text-warning">Ouvrez d&apos;abord votre page de réservation (étape 1).</p>
            ))}
          {canPlace && button.placed && (
            <ActionForm
              action={removeGoogleButtonAction}
              hidden={{ establishmentId: establishmentId }}
              submit="Retirer le bouton de Google"
              buttonClass={small}
              pending="Envoi à Google…"
              confirm="Retirer le bouton « Réserver » de votre fiche Google ? Les clients ne pourront plus réserver depuis Google par ALTAIR. Vous pourrez le remettre ici."
            />
          )}
        </>
      )}
    </>
  );
}
