import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";

/** Aucune boîte d'envoi : dit avant d'appuyer, à la place du bouton qui répondait non après coup (C05-127). */
export function MailOff({ children }: { children: React.ReactNode }) {
  return (
    <Alert tone="warning" title="L'envoi d'e-mails n'est pas activé">
      {children}{" "}
      <LienIci href="/administration/connexions" className="font-semibold text-accent hover:underline">
        Activer l&apos;envoi dans Réglages › Connexions
      </LienIci>
      .
    </Alert>
  );
}
