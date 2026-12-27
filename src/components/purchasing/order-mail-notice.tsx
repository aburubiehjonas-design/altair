import { formatPhone } from "@/lib/contact";
import { Phone } from "lucide-react";
import { MailLink } from "./mail-link";
import { buttonClass } from "@/components/ui/primitives";
import type { PrefilledMail } from "@/lib/purchasing/mail-link";
import type { OrderMailState } from "@/lib/purchasing/order-mail-state";

const at = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
/** « 01 23 45 67 89 » → « tel:0123456789 » (le + international est gardé). */
export const telHref = (phone: string) => `tel:${phone.replace(/\(0\)/, "").replace(/[^\d+]/g, "")}`;

/**
 * Transmission de la commande au fournisseur (audit Achats AC-01 et AC-02, v0.587) : ce qui est vraiment parti, et quoi faire
 * quand rien n'est parti (appeler, envoyer le bon soi-même, puis « Le fournisseur a confirmé »).
 */
export function OrderMailNotice({
  state,
  phone,
  mailto,
  canManage,
}: {
  state: OrderMailState;
  phone: string | null;
  mailto: PrefilledMail | null;
  canManage: boolean;
}) {
  if (state.kind === "parti")
    return (
      <p className="mb-4 text-xs text-muted" data-order-emailed data-order-mail="parti">
        E-mail parti chez le fournisseur ({state.to}){state.at ? ` le ${at(state.at)}` : ""}.
      </p>
    );
  if (state.kind === "en_cours")
    return (
      <p className="mb-4 text-sm text-muted" data-order-mail="en_cours">
        E-mail en cours d&apos;envoi à {state.to}
        {state.error
          ? ` · essai refusé (${state.error})${state.next ? `, nouvel essai à ${at(state.next).slice(-5)}` : ""}`
          : ""}
        .
      </p>
    );
  const failed = state.kind === "echec";
  return (
    <div
      className={`mb-4 rounded-2xl border p-4 ${failed ? "border-danger/40 bg-danger/5" : "border-warning/40 bg-warning/10"}`}
      data-order-mail={state.kind}
    >
      <p className="font-semibold">
        {failed ? "L'e-mail n'est pas parti chez le fournisseur." : "Le fournisseur n'a pas encore cette commande."}
      </p>
      <p className="mt-1 text-sm">
        {failed
          ? `Adresse : ${state.to}${state.error ? ` · ${state.error.replace(/\.$/, "")}` : ""}. `
          : "Aucun e-mail n'est parti. "}
        Transmettez-la vous-même{canManage ? ", puis appuyez sur « Le fournisseur a confirmé »" : ""}.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {phone && (
          <a href={telHref(phone)} className={buttonClass("primary", "sm")} data-order-call>
            <Phone className="h-4 w-4" aria-hidden /> Appeler {formatPhone(phone)}
          </a>
        )}
        {mailto && <MailLink mail={mailto} label="E-mail depuis ma messagerie" />}
      </div>
    </div>
  );
}
