import Link from "next/link";
import { Alert } from "@/components/ui/primitives";

/** Réception enregistrée, mais pas son contrôle HACCP : dit sur la commande et sur la demande d'avoir ouverte à sa place (C01-082). */
export function HaccpReceptionAlert() {
  return (
    <div className="mb-4" data-reception-haccp-erreur>
      <Alert tone="warning" title="Contrôle non versé au registre HACCP">
        La réception est enregistrée, mais son contrôle HACCP (températures, emballages) n&apos;a pas pu l&apos;être.
        Saisissez-le dans{" "}
        <Link className="underline" href="/haccp/receptions/nouvelle">
          HACCP › Livraisons
        </Link>{" "}
        pour garder la traçabilité.
      </Alert>
    </div>
  );
}
