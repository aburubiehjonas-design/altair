import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";

const ASK_OWNER = "Demandez au propriétaire du compte de l'activer dans Réglages › Connexions.";

/**
 * Aucune boîte d'envoi : dit avant d'appuyer, à la place du bouton qui répondait non après coup (C05-127).
 * `can` : droit de relier la boîte. Sans lui, Connexions ne montre pas les e-mails : le lien menait à rien (C05-134).
 */
export function MailOff({ can, children }: { can: boolean; children: React.ReactNode }) {
  return (
    <Alert tone="warning" title="L'envoi d'e-mails n'est pas activé">
      {children}{" "}
      {can ? (
        <>
          <LienIci href="/administration/connexions" className="font-semibold text-accent hover:underline">
            Activer l&apos;envoi dans Réglages › Connexions
          </LienIci>
          .
        </>
      ) : (
        ASK_OWNER
      )}
    </Alert>
  );
}
