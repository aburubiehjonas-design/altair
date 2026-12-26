import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";

/** Réception enregistrée, mais pas son contrôle HACCP : dit sur la commande et sur la demande d'avoir ouverte à sa place (C01-082). */
export function HaccpReceptionAlert() {
  return (
    <div className="mb-4" data-reception-haccp-erreur>
      <Alert tone="warning" title="Contrôle non versé au registre HACCP">
        La réception est enregistrée, mais son contrôle HACCP (températures, emballages) n&apos;a pas pu l&apos;être.
        Saisissez-le dans{" "}
        <LienIci className="underline" href="/haccp/receptions/nouvelle">
          HACCP › Livraisons
        </LienIci>{" "}
        pour garder la traçabilité.
      </Alert>
    </div>
  );
}
