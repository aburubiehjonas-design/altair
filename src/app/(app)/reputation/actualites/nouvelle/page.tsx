import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { addDaysIso } from "@/lib/social/rules";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { contenuRepris } from "@/lib/google-posts/rules";
import { getGooglePost } from "@/lib/services/marketing/google-posts";
import { GooglePostError } from "@/lib/services/marketing/google-posts-commun";
import { googlePostPhotos } from "@/lib/services/marketing/google-posts-visuels";
import { getGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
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
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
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
  const today = todayParis();
  const tomorrow = addDaysIso(today, 1);
  // « Reprendre ce texte » (tour 62) : introuvable ou d'un autre restaurant, le formulaire s'ouvre vide.
  const old =
    typeof sp.depuis === "string"
      ? await getGooglePost(s.ctx, sp.depuis).catch((e) => {
          if (e instanceof GooglePostError || e instanceof PermissionDeniedError) return null;
          throw e;
        })
      : null;
  const from = old && old.establishmentId === est.id ? contenuRepris(old, today) : null;
  // Photo demandée depuis Mes photos, sinon celle de l'actualité reprise si elle est toujours là.
  const wanted = typeof sp.photo === "string" ? sp.photo : (from?.photoMediaId ?? null);
  const library = await googlePostPhotos(s.ctx, est.id, wanted);
  const chosen = library.photos.find((p) => p.id === wanted)?.id ?? null;
  return (
    <>
      <PageHeader
        eyebrow="Actualités Google"
        title="Écrire une actualité"
        description="Elle part sans autre validation, entre 8 h et 22 h, si l'accès Google est actif."
      />
      {from?.hasImage && !chosen && (
        <div className="mb-4">
          <Alert tone="info" title="Le texte est repris, sans l'image de l'ancienne actualité." />
        </div>
      )}
      <Card>
        <ActionForm action={createGooglePostAction} submit="Planifier l'actualité" pending="Enregistrement…">
          <EstablishmentPost
            establishments={
              // Le bouton de l'actualité reprise, pour son restaurant seulement.
              from
                ? establishments.map((e) =>
                    e.id === est.id ? { ...e, ctaType: from.ctaType, ctaUrl: from.ctaUrl } : e,
                  )
                : establishments
            }
            selected={est.id}
            library={{
              ...library,
              chosen,
              asked: !!chosen && typeof sp.photo === "string",
              canAdd: hasPermission(s.ctx, "marketing.manage"),
            }}
            key={`${from?.id ?? "vide"}:${typeof sp.photo === "string" ? chosen : ""}`}
            v={{
              topicType: from?.topicType ?? "STANDARD",
              summary: from?.summary ?? "",
              eventTitle: from?.eventTitle ?? null,
              eventStartDate: from?.eventStartDate ?? null,
              eventStartTime: from?.eventStartTime ?? null,
              eventEndDate: from?.eventEndDate ?? null,
              eventEndTime: from?.eventEndTime ?? null,
              offerCoupon: from?.offerCoupon ?? null,
              offerUrl: from?.offerUrl ?? null,
              offerTerms: from?.offerTerms ?? null,
              scheduledFor: `${tomorrow}T${establishments.find((e) => e.id === est.id)!.postTime}`,
            }}
          />
        </ActionForm>
      </Card>
    </>
  );
}
