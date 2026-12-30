import type { Metadata } from "next";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { publicOrigin } from "@/lib/http/public-origin";
import { announcementBookingLink } from "@/lib/services/reservations/booking-channels";
import { getWhatsapp, whatsappContacts } from "@/lib/services/marketing/whatsapp";
import { formatPhone } from "@/lib/contact";
import { dateFr } from "@/lib/format/premier-du-mois";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { contactAction } from "./actions";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "WhatsApp" };
const jourMois = dateFr({ day: "numeric", month: "long", timeZone: "UTC" });
const jour = (iso: string) => jourMois.format(new Date(`${iso}T12:00:00Z`));
const H2 = ({ children }: { children: React.ReactNode }) => (
  <h2 className="mb-2 text-lead font-bold tracking-[-0.02em] text-fg">{children}</h2>
);

export default async function WhatsappPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const origin = publicOrigin(await headers());
  const wa = await getWhatsapp(s.ctx, est.id);
  const canList = hasPermission(s.ctx, "customers.view");
  const contacts = canList ? await whatsappContacts(s.ctx, est.id) : [];
  const bookingUrl = await announcementBookingLink(s.ctx, est.id, origin);
  return (
    <>
      <PageHeader
        eyebrow="Marketing · WhatsApp"
        title="WhatsApp"
        description="Annoncez vos soirées et vos menus à vos clients, et laissez-les vous écrire."
        actions={<EstablishmentPicker action="/whatsapp" establishments={scope.establishments} selected={est.id} />}
      />
      <div className="grid max-w-2xl items-start gap-6 xl:max-w-none xl:grid-cols-2">
        <div className="space-y-4">
          <H2>Annonce</H2>
          <Card data-wa-free>
            <p className="mb-3 text-sm">
              <b className="num">{wa.audience}</b> {wa.audience >= 2 ? "clients" : "client"} d&apos;accord pour recevoir
              vos nouvelles sur WhatsApp (case cochée en réservant).
            </p>
            {wa.away && (
              <div className="mb-3" data-wa-closed>
                <Alert
                  tone="warning"
                  title={
                    wa.away.now
                      ? `Le restaurant est fermé jusqu'au ${jour(wa.away.to)}`
                      : `Le restaurant ferme du ${jour(wa.away.from)} au ${jour(wa.away.to)}`
                  }
                >
                  Si votre annonce invite à venir, dites la date de réouverture ou envoyez-la plus tard.
                </Alert>
              </div>
            )}
            <Composer initial="" bookingUrl={bookingUrl} />
            <p className="mt-3 text-xs text-muted">
              WhatsApp s&apos;ouvre avec le message prêt : envoyez-le à votre chaîne, à une liste de diffusion ou à vos
              contacts depuis l&apos;application WhatsApp Business (gratuite). Une liste de diffusion n&apos;atteint que
              les clients qui ont enregistré votre numéro.
            </p>
          </Card>
        </div>
        <div className="space-y-4">
          <H2>Clients d&apos;accord</H2>
          <Card data-wa-contacts>
            {!canList ? (
              <p className="text-sm text-muted">Demandez le droit de voir les clients pour afficher leurs numéros.</p>
            ) : !contacts.length ? (
              <p className="text-sm text-muted">
                Aucun client d&apos;accord pour l&apos;instant : la case se coche en réservant sur votre page.
              </p>
            ) : (
              <>
                <p className="mb-3 text-sm">
                  Importez ces contacts dans le téléphone du restaurant : votre liste de diffusion WhatsApp Business les
                  atteindra.
                </p>
                <a
                  href={`/whatsapp/contacts?e=${est.id}`}
                  className="inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9"
                  download
                  data-wa-vcf
                >
                  {contacts.length >= 2 ? `Télécharger les ${contacts.length} contacts` : "Télécharger le contact"}
                </a>
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm text-accent">Voir la liste</summary>
                  <ul className="mt-2 divide-y divide-border text-sm">
                    {contacts.map((c) => (
                      <li key={c.number} className="flex justify-between gap-3 py-1.5">
                        <span className="min-w-0 truncate">{[c.firstName, c.lastName].filter(Boolean).join(" ")}</span>
                        <a
                          href={`https://wa.me/${c.number}`}
                          target="_blank"
                          rel="noreferrer"
                          className="num text-accent"
                        >
                          {formatPhone(`+${c.number}`)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
                <p className="mt-3 text-xs text-muted">
                  Un client qui ne veut plus de vos nouvelles se retire de sa fiche (Clients) : il sort de cette liste.
                  Retirez-le aussi de votre liste de diffusion WhatsApp : ALTAIR n&apos;y a pas accès.
                </p>
              </>
            )}
          </Card>

          <H2>Bouton «&nbsp;Écrire sur WhatsApp&nbsp;»</H2>
          <Card data-wa-contact>
            <p className="mb-3 text-sm text-muted">
              Sur votre page de réservation : le client vous écrit sur WhatsApp en un geste. Gratuit.
            </p>
            {manage ? (
              <ActionForm action={contactAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
                <div className="max-w-72">
                  <Label htmlFor="wa-phone">Numéro WhatsApp du restaurant</Label>
                  <Input
                    id="wa-phone"
                    name="phone"
                    type="tel"
                    defaultValue={wa.contactPhone ? formatPhone(`+${wa.contactPhone}`) : ""}
                    placeholder="06 12 34 56 78"
                  />
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm">{wa.contactPhone ? formatPhone(`+${wa.contactPhone}`) : "Aucun numéro."}</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
