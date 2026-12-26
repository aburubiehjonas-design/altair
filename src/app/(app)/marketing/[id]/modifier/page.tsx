import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { versionCampagne } from "@/lib/marketing/version-vue";
import { notFound, redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { CampaignError, getCampaign, segmentCounts } from "@/lib/services/marketing/marketing";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { updateCampaignAction } from "../../actions";
import { CampaignFields } from "../../fields";

export const metadata: Metadata = { title: "Modifier la campagne" };

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.manage");
  const { id } = await params;
  const today = todayParis();
  const c = await getCampaign(s.ctx, id, today).catch((e) => {
    if (e instanceof CampaignError) notFound();
    throw e;
  });
  if (c.status !== "brouillon") redirect(`/marketing/${id}`);
  const scope = await loadScope(s.ctx, {}, { allowAll: false });
  const counts = await segmentCounts(s.ctx, c.establishmentId, today);
  return (
    <>
      <RestaurantFiche id={c.establishmentId} />
      <PageHeader eyebrow="Marketing · Newsletter" title={`Modifier « ${c.title} »`} />
      <Card className="max-w-3xl">
        <ActionForm
          action={updateCampaignAction}
          hidden={{ id, vue: versionCampagne(c) }}
          submit="Enregistrer"
          pending="Enregistrement…"
          buttonClass="inline-flex h-11 items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50"
        >
          <CampaignFields c={c} establishments={scope.establishments} counts={counts} />
        </ActionForm>
      </Card>
    </>
  );
}
