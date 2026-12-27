import type { Metadata } from "next";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatPhone } from "@/lib/contact";
import { publicOrigin } from "@/lib/http/public-origin";
import { getReviewCard } from "@/lib/services/marketing/review-card";
import { newsletterBookingLinks } from "@/lib/services/reservations/booking-channels";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { findTemplate, templateTexts } from "@/lib/marketing/rules";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { createCampaignAction } from "../actions";
import { CampaignFields } from "../fields";

export const metadata: Metadata = { title: "Nouvelle campagne" };

export default async function NewCampaignPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const t = findTemplate(typeof sp.modele === "string" ? sp.modele : null);
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const ests = [...scope.establishments].sort((a, b) =>
    a.id === scope.selection ? -1 : b.id === scope.selection ? 1 : 0,
  );
  const first = ests[0]!.id;
  const origin = publicOrigin(await headers());
  const [counts, bookingLinks, card] = await Promise.all([
    segmentCounts(s.ctx, first, todayParis()),
    newsletterBookingLinks(
      s.ctx,
      ests.map((e) => e.id),
      origin,
    ),
    // Téléphone et lien d'avis du restaurant : les mêmes que sur sa carte d'avis.
    t && hasPermission(s.ctx, "reviews.view") ? getReviewCard(s.ctx, first, undefined, origin) : null,
  ]);
  const links = {
    booking: Object.hasOwn(bookingLinks, first) ? bookingLinks[first] : null,
    review: card?.reviewUrl,
    phone: formatPhone(card?.defaults.telephone) || null,
  };
  const texts = t ? templateTexts(t, links) : null;
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Newsletter"
        title="Nouvelle campagne"
        description="Choisissez à qui écrire, rédigez votre message : vous le relisez et vous l'envoyez à vous-même avant l'envoi réel."
      />
      <Card className="max-w-3xl">
        <ActionForm
          action={createCampaignAction}
          submit="Enregistrer et relire"
          pending="Enregistrement…"
          buttonClass="inline-flex h-11 items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50"
        >
          <CampaignFields
            establishments={ests}
            counts={counts}
            bookingLinks={bookingLinks}
            ownTexts={!!t && !!texts && (texts.body !== t.body || texts.sms !== t.sms)}
            c={
              t && texts
                ? {
                    establishmentId: first,
                    title: t.title,
                    segment: t.segment,
                    subject: t.subject,
                    body: texts.body,
                    smsText: texts.sms,
                  }
                : undefined
            }
          />
        </ActionForm>
      </Card>
    </>
  );
}
