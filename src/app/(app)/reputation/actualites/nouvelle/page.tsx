import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { addDaysIso } from "@/lib/social/rules";
import { getGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { createGooglePostAction } from "../../actualites-actions";
import { EstablishmentPost } from "./establishment-post";

export const metadata: Metadata = { title: "Écrire une actualité Google" };
export const dynamic = "force-dynamic";

export default async function NewGooglePostPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const establishments = await Promise.all(
    scope.establishments.map(async (e) => {
      const st = await getGooglePostSettings(s.ctx, e.id);
      return {
        id: e.id,
        name: e.name,
        ctaType: st.defaultCtaType,
        ctaUrl: st.defaultCtaUrl,
        postTime: st.postTime,
        notReady: st.readiness.ready
          ? null
          : { text: st.readiness.text, tone: st.readiness.code === "demo" ? ("demo" as const) : ("warning" as const) },
      };
    }),
  );
  const tomorrow = addDaysIso(todayParis(), 1);
  return (
    <>
      <PageHeader
        eyebrow="Actualités Google"
        title="Écrire une actualité"
        description="Elle part sans autre validation, entre 8 h et 22 h, si l'accès Google est actif."
      />
      <Card>
        <ActionForm action={createGooglePostAction} submit="Planifier l'actualité" pending="Enregistrement…">
          <EstablishmentPost
            establishments={establishments}
            selected={est.id}
            v={{
              topicType: "STANDARD",
              summary: "",
              eventTitle: null,
              eventStartDate: null,
              eventStartTime: null,
              eventEndDate: null,
              eventEndTime: null,
              offerCoupon: null,
              offerUrl: null,
              offerTerms: null,
              scheduledFor: `${tomorrow}T${establishments.find((e) => e.id === est.id)!.postTime}`,
            }}
          />
        </ActionForm>
      </Card>
    </>
  );
}
