/** Fiche client : fusion des doublons et effacement RGPD. */
import Link from "next/link";
import { possibleDuplicates } from "@/lib/services/reservations/customers";
import { formatPhone } from "@/lib/reservations/rules";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { anonymizeAction, mergeCustomerAction } from "../actions";
import { btn } from "./commun";

/** Fiches au même téléphone, au même e-mail ou au même nom, à fusionner dans celle-ci. */
export function Doublons({
  customerId,
  dups,
}: {
  customerId: string;
  dups: Awaited<ReturnType<typeof possibleDuplicates>>;
}) {
  return (
    <Card data-duplicates>
      <h2 className="mb-1 text-lead font-semibold text-fg">Doublons possibles</h2>
      <p className="mb-3 text-xs text-muted">
        Même téléphone, même e-mail ou même nom. Si c&apos;est le même client, fusionnez : réservations, devis et
        demandes passent sur cette fiche, les champs vides sont complétés, les allergies et l&apos;autre numéro sont
        gardés. Irréversible.
      </p>
      <ul className="space-y-3">
        {dups.map((d) => (
          <li key={d.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
            <Link href={`/clients/${d.id}`} className="block py-1 text-sm font-medium hover:text-accent">
              {[d.firstName, d.lastName].filter(Boolean).join(" ")}
            </Link>
            <p className="text-xs text-muted">
              {[formatPhone(d.phone), d.email].filter(Boolean).join(" · ") || "Sans coordonnées"}
            </p>
            <ActionForm
              action={mergeCustomerAction}
              hidden={{ id: customerId, other: d.id }}
              submit="Fusionner dans cette fiche"
              buttonClass={`${btn} mt-2 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
              confirm={`Fusionner la fiche « ${[d.firstName, d.lastName].filter(Boolean).join(" ")} » dans celle-ci ? Elle disparaîtra.`}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Anonymisation à la demande du client. */
export function Effacement({ customerId }: { customerId: string }) {
  return (
    <Card>
      <h2 className="mb-1 text-lead font-semibold text-fg">Effacer les données (RGPD)</h2>
      <PhoneFold label="Voir et effacer">
        <p className="mb-3 text-xs text-muted">
          À la demande du client : nom, téléphone, e-mail, allergies, préférences et notes sont effacés de la fiche, de
          ses réservations, des newsletters et des e-mails envoyés, et sa carte de fidélité est désactivée. Les
          réservations restent dans les chiffres, sans nom ; un devis accepté est gardé 10 ans (pièce comptable).
          Irréversible.
        </p>
        <ActionForm
          action={anonymizeAction}
          hidden={{ id: customerId }}
          submit="Anonymiser la fiche"
          buttonClass={`${btn} w-full border border-danger/50 bg-surface text-danger shadow-xs hover:bg-danger/8`}
          confirm="Anonymiser définitivement cette fiche client ? Son nom, son téléphone, son e-mail et ses notes sont effacés, sans retour possible."
        >
          <div>
            <Label htmlFor="c-confirm" required>
              Tapez ANONYMISER pour confirmer
            </Label>
            <Input id="c-confirm" name="confirm" required autoComplete="off" />
          </div>
        </ActionForm>
      </PhoneFold>
    </Card>
  );
}
