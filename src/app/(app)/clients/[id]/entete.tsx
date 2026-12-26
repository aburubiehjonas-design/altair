/** Fiche client : titre, actions, coordonnées et notes. */
import { OpenedSince } from "@/components/ui/opened-since";
import Link from "next/link";
import { Star } from "lucide-react";
import { formatPhone } from "@/lib/reservations/rules";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { updateCustomerAction } from "../actions";
import { CustomerFields } from "../customer-fields";
import { btn, fmt, type Client, type Fiche } from "./commun";

/** Titre de la fiche, étiquettes, nouvelle réservation et export RGPD. */
export function Entete({
  c,
  name,
  canReserve,
  canPrivacyExport,
}: {
  c: Client;
  name: string;
  canReserve: boolean;
  canPrivacyExport: boolean;
}) {
  return (
    <PageHeader
      eyebrow="Marketing · Clients"
      title={name}
      description={
        <span className="flex flex-wrap items-center gap-2">
          {c.vip && (
            <Badge tone="accent">
              <Star className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
              VIP
            </Badge>
          )}
          {c.tags.map((t) => (
            <Link key={t} href={`/clients?tag=${encodeURIComponent(t)}`} data-tag={t}>
              <Badge tone="neutral">{t}</Badge>
            </Link>
          ))}
          {c.anonymizedAt && <Badge tone="neutral">Anonymisée le {fmtDateTime(c.anonymizedAt)}</Badge>}
          {[formatPhone(c.phone), c.email].filter(Boolean).join(" · ")}
        </span>
      }
      actions={
        canReserve || canPrivacyExport ? (
          <div className="flex flex-wrap items-start gap-2">
            {canReserve && (
              <Link
                href={`/reservations/nouvelle?client=${c.id}`}
                className={`${btn} bg-accent text-white shadow-accent hover:bg-accent-strong`}
              >
                Nouvelle réservation
              </Link>
            )}
            {canPrivacyExport && (
              <details className="text-sm" data-privacy-export>
                <summary
                  className={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 cursor-pointer list-none`}
                >
                  Export RGPD (ZIP)
                </summary>
                <div className="mt-2 max-w-xs rounded-2xl border border-border bg-surface p-4 text-xs leading-relaxed shadow-xs">
                  <p className="mb-2">
                    Toutes les données de ce client dans l&apos;organisation (fiche, réservations, devis, demandes,
                    campagnes). L&apos;export est tracé ; vérifiez-le avant de le remettre.
                  </p>
                  <a
                    href={`/conformite/rgpd/export?client=${c.id}`}
                    className="font-medium text-accent hover:underline"
                  >
                    Télécharger l&apos;export
                  </a>
                </div>
              </details>
            )}
          </div>
        ) : undefined
      }
    />
  );
}

/** Coordonnées et notes, modifiables selon le droit. */
export function Coordonnees({
  c,
  favouriteTable,
  knownTags,
  canManage,
}: {
  c: Client;
  favouriteTable: Fiche["stats"]["favouriteTable"];
  knownTags: string[];
  canManage: boolean;
}) {
  return (
    <Card>
      <CardTitle hint={favouriteTable ? `Table habituelle : ${favouriteTable}` : undefined}>Fiche</CardTitle>
      {canManage ? (
        <PhoneFold label="Modifier les coordonnées et les notes">
          <ActionForm
            action={updateCustomerAction}
            hidden={{ id: c.id }}
            submit="Enregistrer la fiche"
            buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong sm:w-auto`}
          >
            <OpenedSince />
            <CustomerFields c={c} knownTags={knownTags} />
          </ActionForm>
        </PhoneFold>
      ) : (
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          {(
            [
              ["Anniversaire", c.birthday ? fmt(c.birthday, { day: "numeric", month: "long" }) : "—"],
              ["Préférences", c.preferences ?? "—"],
              ["Notes", c.notes ?? "—"],
            ] as [string, string][]
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
