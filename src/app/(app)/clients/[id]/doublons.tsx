/** Fiche client : fusion des doublons et effacement RGPD. */
import Link from "next/link";
import { possibleDuplicates } from "@/lib/services/reservations/customers-doublons";
import { formatPhone } from "@/lib/reservations/rules";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { anonymizeAction, mergeCustomerAction } from "../actions";
import type { leadsToErase } from "@/lib/services/marketing/lead-clients";
import { pluriel } from "@/lib/format/pluriel";
import { btn, fmt } from "./commun";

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
export function Effacement({
  customerId,
  next,
  groups,
}: {
  customerId: string;
  /** Prochaine réservation (« samedi 2 janvier à 20 h 00 »), s'il est encore attendu. */ next: string | null;
  /** Demandes de groupe en cours, supprimées avec la fiche (C04-337). */
  groups: Awaited<ReturnType<typeof leadsToErase>>;
}) {
  const first = groups[0];
  const what =
    groups.length > 1
      ? `Ses ${groups.length} demandes de groupe en cours seront supprimées`
      : "Sa demande de groupe en cours sera supprimée";
  const group = first
    ? `${what}${first.eventDate ? ` (${groups.length > 1 ? "la première " : ""}le ${fmt(first.eventDate)}${first.guests ? `, ${pluriel(first.guests, "personne")}` : ""})` : ""}.`
    : "";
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
        {next && (
          <p className="mb-3 text-xs font-medium text-warning" data-erase-next>
            Ce client est attendu {next}. Effacé, il n&apos;aura plus ni nom ni téléphone dans vos réservations :
            annulez d&apos;abord la table s&apos;il ne vient plus.
          </p>
        )}
        {group && (
          <p className="mb-3 text-xs font-medium text-warning" data-erase-groups={groups.length}>
            {group} Si le groupe vient toujours, notez d&apos;abord sa table au nom de quelqu&apos;un d&apos;autre.
          </p>
        )}
        <ActionForm
          action={anonymizeAction}
          hidden={{ id: customerId }}
          submit="Anonymiser la fiche"
          buttonClass={`${btn} w-full border border-danger/50 bg-surface text-danger shadow-xs hover:bg-danger/8`}
          confirm={`Anonymiser définitivement cette fiche client ? Son nom, son téléphone, son e-mail et ses notes sont effacés, sans retour possible.${next ? ` Il est encore attendu ${next}.` : ""}${group ? ` ${group}` : ""}`}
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
