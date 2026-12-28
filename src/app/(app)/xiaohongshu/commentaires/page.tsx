import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { requestNow } from "@/lib/request-now";
import { parisDay } from "@/lib/social/rules";
import { getXhsFacts, getXhsProfile } from "@/lib/services/marketing/xiaohongshu";
import { xhsCommentsToSee } from "@/lib/services/marketing/xiaohongshu-publications";
import { XhsThumb, xhsScope, xhsWhen, type SP } from "@/components/xiaohongshu/shared";
import { XhsCommentHelper } from "@/components/xiaohongshu/comment-helper";
import { XhsSettingsForm } from "@/components/xiaohongshu/settings-form";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { xhsSeenAction } from "../actions";

export const metadata: Metadata = { title: "Commentaires · Xiaohongshu" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.view");
  const { est, picker } = await xhsScope(s, await searchParams, "/xiaohongshu/commentaires");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const now = requestNow();
  const [facts, profile, due] = await Promise.all([
    getXhsFacts(s.ctx, est.id, now),
    getXhsProfile(s.ctx, est.id),
    xhsCommentsToSee(s.ctx, est.id),
  ]);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const missing = [
    !facts.hoursFr && "les horaires",
    !facts.address && "l'adresse",
    !facts.mains && "le prix des plats",
  ].filter(Boolean);
  return (
    <>
      <PageHeader
        title="Commentaires"
        description="ALTAIR reconnaît la question et propose la réponse, en chinois ou en français."
        actions={picker}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(260px,2fr)]">
        <Card>
          <CardTitle>Répondre à un commentaire</CardTitle>
          <XhsCommentHelper key={est.id} facts={facts} today={parisDay(now)} />
        </Card>
        <div className="grid gap-4">
          <Card>
            <CardTitle>À regarder maintenant</CardTitle>
            {due.length ? (
              <ul className="divide-y divide-border" data-xhs-due>
                {due.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                    <XhsThumb mediaId={p.mediaIds[0]} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p lang="zh" className="text-sm font-semibold wrap-anywhere">
                        {p.title}
                      </p>
                      {/* Le titre est en chinois : la photo et le sujet en français disent de quelle publication il s'agit. */}
                      <p className="text-sm text-muted">{p.label}</p>
                      <p className="text-sm text-muted">{xhsWhen(p.publishedAt ?? p.scheduledAt)}</p>
                    </div>
                    {manage && (
                      <ActionForm
                        action={xhsSeenAction}
                        hidden={{ id: p.id }}
                        submit="Vu"
                        pending="…"
                        className="space-y-0"
                        buttonClass={buttonClass("secondary")}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Rien à regarder pour l&apos;instant.</p>
            )}
          </Card>
          <Card>
            <CardTitle>Infos utilisées dans les réponses</CardTitle>
            <XhsSettingsForm
              establishmentId={est.id}
              manage={manage}
              toggles={[
                { key: "menuZh", label: "Nous avons une carte en chinois", on: profile.menuZh },
                { key: "alipay", label: "Nous acceptons Alipay et WeChat Pay", on: profile.alipay },
              ]}
            />
            <p className="mt-3 text-sm text-muted">
              Prix, horaires et adresse viennent de vos fiches ALTAIR.
              {missing.length > 0 && ` Donnée manquante : ${missing.join(", ")}. La réponse invite à écrire en privé.`}
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
