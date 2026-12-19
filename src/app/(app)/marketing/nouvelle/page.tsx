import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { findTemplate } from "@/lib/marketing/rules";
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
  const counts = await segmentCounts(s.ctx, ests[0]!.id, todayParis());
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Newsletter"
        title="Nouvelle campagne"
        description="Choisissez à qui écrire, rédigez votre message : vous le relisez et vous l'envoyez à vous-même avant l'envoi réel. Pour compter les réservations venues de vos e-mails, mettez le lien « E-mails aux clients » de Réservations › Horaires."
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
            c={
              t
                ? {
                    establishmentId: ests[0]!.id,
                    title: t.title,
                    segment: t.segment,
                    subject: t.subject,
                    body: t.body,
                    smsText: t.sms,
                  }
                : undefined
            }
          />
        </ActionForm>
      </Card>
    </>
  );
}
