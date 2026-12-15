import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { publicOrigin } from "@/lib/http/public-origin";
import { getOnlineSettings } from "@/lib/services/online-booking";
import { getEvent } from "@/lib/services/marketing-calendar";
import { getWhatsapp } from "@/lib/services/whatsapp";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "../haccp/ui";
import { contactAction } from "./actions";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "WhatsApp" };
const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="mb-2 text-[17px] font-bold tracking-[-0.02em] text-fg">{children}</h2>;
/** Légende du calendrier sans les mots-dièse (inutiles sur WhatsApp). */
const fromCaption = (c: string) => c.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();

export default async function WhatsappPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const origin = publicOrigin(await headers());
  const wa = await getWhatsapp(s.ctx, est.id);
  const online = hasPermission(s.ctx, "reservations.view") ? await getOnlineSettings(s.ctx, est.id) : null;
  const bookingUrl = online?.enabled && online.token ? `${origin}/reserver/${online.token}` : null;
  const eventId = typeof sp.evenement === "string" ? sp.evenement : null;
  const ev = eventId ? await getEvent(s.ctx, eventId).catch(() => null) : null;
  const initial = ev ? (ev.caption ? fromCaption(ev.caption) : [ev.title, ev.detail, ev.offer].filter(Boolean).join("\n")) : "";
  return (
    <>
      <PageHeader eyebrow="ALTAIR Marketing" title="WhatsApp" description="Annoncez vos soirées et vos menus à vos clients, et laissez-les vous écrire."
        actions={<EstablishmentPicker action="/whatsapp" establishments={scope.establishments} selected={est.id} />} />
      <div className="max-w-2xl space-y-4">
          <H2>Annonce</H2>
          <Card data-wa-free>
            <p className="mb-3 text-sm"><b className="num">{wa.audience}</b> client(s) d&apos;accord pour recevoir vos nouvelles sur WhatsApp (case cochée en réservant).</p>
            {ev && <p className="mb-3 text-xs text-muted">Préparée depuis l&apos;événement « {ev.title} » du calendrier.</p>}
            <Composer initial={initial} bookingUrl={bookingUrl} />
            <p className="mt-3 text-xs text-muted">WhatsApp s&apos;ouvre avec le message prêt : envoyez-le à votre chaîne, à une liste de diffusion ou à vos contacts depuis l&apos;application WhatsApp Business (gratuite). Une liste de diffusion n&apos;atteint que les clients qui ont enregistré votre numéro.</p>
            {!ev && <p className="mt-2 text-xs"><Link href="/calendrier-marketing" className="text-accent underline">Partir d&apos;un événement du calendrier</Link></p>}
          </Card>

          <H2>Bouton « Écrire sur WhatsApp »</H2>
          <Card data-wa-contact>
            <p className="mb-3 text-sm text-muted">Sur votre page de réservation : le client vous écrit sur WhatsApp en un geste. Gratuit.</p>
            {manage ? (
              <ActionForm action={contactAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
                <div className="max-w-72"><Label htmlFor="wa-phone">Numéro WhatsApp du restaurant</Label>
                  <Input id="wa-phone" name="phone" type="tel" defaultValue={wa.contactPhone ? `+${wa.contactPhone}` : ""} placeholder="06 12 34 56 78" /></div>
              </ActionForm>
            ) : <p className="text-sm">{wa.contactPhone ? `+${wa.contactPhone}` : "Aucun numéro."}</p>}
          </Card>
      </div>
    </>
  );
}
