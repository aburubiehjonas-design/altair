import { deLieu } from "@/lib/format/lieu";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { alerteDatePassee } from "@/lib/social/date-passee";
import { parisDay } from "@/lib/social/rules";
import { requestNow } from "@/lib/request-now";
import { XiaohongshuError } from "@/lib/services/marketing/xiaohongshu-commun";
import { getXhsPost, getXhsProfile } from "@/lib/services/marketing/xiaohongshu";
import { requireEstablishment } from "@/lib/services/core/scope";
import { STATUSES, fullText, type XhsStatus } from "@/lib/xiaohongshu/rules";
import { XhsNotLinked, XhsThumb, xhsWhen } from "@/components/xiaohongshu/shared";
import { XhsPublishSteps } from "@/components/xiaohongshu/publish-steps";
import { Alert, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Publier · Xiaohongshu" };
export const dynamic = "force-dynamic";

/** Ouverte par la notification « C'est l'heure de publier » ou le bouton Publier. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.manage");
  const p = await getXhsPost(s.ctx, (await params).id).catch((e: unknown) => {
    if (e instanceof XiaohongshuError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const [est, profile] = await Promise.all([
    requireEstablishment(s.ctx, p.establishmentId),
    getXhsProfile(s.ctx, p.establishmentId),
  ]);
  const back = (
    <Link href={`/xiaohongshu?e=${est.id}`} className={buttonClass("secondary")}>
      Toutes les publications
    </Link>
  );
  if (p.status !== "prete" && p.status !== "programmee")
    return (
      <EmptyState
        title={
          p.status === "a_valider"
            ? "Cette publication attend d'être validée."
            : `Cette publication est ${STATUSES[p.status as XhsStatus].label.toLowerCase()}.`
        }
        action={back}
      />
    );
  const now = requestNow();
  const past =
    p.status === "prete" ? alerteDatePassee(`${p.title}\n${p.body}`, parisDay(p.scheduledAt), parisDay(now)) : null;
  return (
    <div className="mx-auto max-w-2xl">
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        title={p.status === "programmee" ? "Est-elle parue ?" : "Publier maintenant"}
        meta={
          <>
            Compte {deLieu(est.name)}
            {profile.accountName && (
              <>
                {" : "}
                <strong className="text-fg">{profile.accountName}</strong>
              </>
            )}
          </>
        }
        actions={back}
      />
      <XhsNotLinked linked={profile.linked} name={est.name} />
      {past && (
        <div className="mb-4" data-xhs-past>
          <Alert tone="warning" title={past}>
            <Link href={`/xiaohongshu/preparer?e=${est.id}&p=${p.id}`} className="underline">
              Modifier le texte
            </Link>
          </Alert>
        </div>
      )}
      <Card>
        <div className="flex items-center gap-4 pb-2">
          <XhsThumb mediaId={p.mediaIds[0]} />
          <div className="min-w-0">
            <p lang="zh" className="font-semibold wrap-anywhere">
              {p.title}
            </p>
            <p className="text-sm text-muted">{p.label}</p>
            <p className="text-sm text-muted">{xhsWhen(p.scheduledAt)}</p>
          </div>
        </div>
        {profile.linked && (
          <XhsPublishSteps
            id={p.id}
            establishmentId={p.establishmentId}
            title={p.title}
            text={fullText(p.body, p.hashtags)}
            photos={p.mediaIds.map((_, i) => `/xiaohongshu/photo/${p.id}/${i + 1}`)}
            canSchedule={p.scheduledAt > now}
            confirmOnly={p.status === "programmee"}
          />
        )}
      </Card>
    </div>
  );
}
