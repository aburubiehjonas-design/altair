import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { addDaysIso } from "@/lib/social/rules";
import { getGooglePostSettings } from "@/lib/services/marketing/google-posts";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { createGooglePostAction } from "../../actualites-actions";
import { PostFields } from "../post-fields";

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
  const st = await getGooglePostSettings(s.ctx, est.id);
  const tomorrow = addDaysIso(todayParis(), 1);
  return (
    <>
      <PageHeader
        eyebrow="Actualités Google"
        title="Écrire une actualité"
        description="Une actualité écrite ici est validée d'office : elle partira à la date choisie, entre 8 h et 22 h, dès que l'accès Google est actif."
      />
      {!st.readiness.ready && (
        <div className="mb-4">
          <Alert tone={st.readiness.code === "demo" ? "demo" : "warning"} title={st.readiness.text} />
        </div>
      )}
      <Card>
        <ActionForm action={createGooglePostAction} submit="Planifier l'actualité" pending="Enregistrement…">
          <div>
            <Label htmlFor="establishmentId" required>
              Établissement
            </Label>
            <Select id="establishmentId" name="establishmentId" defaultValue={est.id}>
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <PostFields
            v={{
              topicType: "STANDARD",
              summary: "",
              ctaType: st.defaultCtaType,
              ctaUrl: st.defaultCtaUrl,
              eventTitle: null,
              eventStartDate: null,
              eventStartTime: null,
              eventEndDate: null,
              eventEndTime: null,
              offerCoupon: null,
              offerUrl: null,
              offerTerms: null,
              scheduledFor: `${tomorrow}T${st.postTime}`,
            }}
          />
        </ActionForm>
      </Card>
    </>
  );
}
