import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import {
  EDITABLE_STATUSES,
  SOCIAL_STATUSES,
  frLongDay,
  networkLabel,
  parisDay,
  parisTime,
  type SocialStatus,
} from "@/lib/social/rules";
import { announcesClosure } from "@/lib/social/deja-dit";
import { AWAITING_ACCESS } from "@/lib/services/marketing/social-envoi";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { getPost, postWarnings, sourceText } from "@/lib/services/marketing/social";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { db } from "@/lib/db/pool";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { postsNeedingImage } from "@/lib/services/marketing/social-images";
import { todayParis } from "@/lib/web/scope";
import { requestNow } from "@/lib/request-now";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { modifiableSurFacebook } from "@/lib/social/en-ligne";
import { Avertissements, EnLigneFacebook, Gestes, Recopie, Reglages, Visuel } from "./publication-parties";
import { copyTargets } from "@/lib/services/marketing/social-engagement";
import { ImageRenderer } from "../image-renderer";
import { NotLinked } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Publication" };
export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const p = await getPost(s.ctx, (await params).id).catch((e) => {
    if (e instanceof SocialError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const editable = manage && EDITABLE_STATUSES.includes(p.status as SocialStatus);
  const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status, tone: "neutral" as const };
  const pending =
    editable && !p.hasImage ? (await postsNeedingImage(s.ctx, [p.establishmentId])).filter((x) => x.id === p.id) : [];
  const today = todayParis();
  // Heure déjà passée : validée, la publication part tout de suite (C04-192).
  const late = p.scheduledAt.getTime() < requestNow().getTime();
  // Réseaux où la publication est visible (« external » garde aussi la préparation d'un reel chez Instagram).
  const online = p.networks.filter((n) => p.external[n]);
  const missing = p.networks.filter((n) => !p.external[n]).map(networkLabel);
  // Recopier (v0.699) : publication photo, vers les autres établissements accessibles.
  const copyable = manage && p.status !== "annule" && p.kind !== "reel" && !p.visualId && p.mediaIds.length > 0;
  // Une publication à venir ne part pas tant que le compte n'est pas relié : le dire ici aussi.
  const waiting = p.status === "planifie" || p.status === "a_valider";
  // En échec, « Nouvel essai » la fait partir aujourd'hui : les mêmes points à relire, comme sur Google (C04-380).
  const toRead = waiting || p.status === "echec";
  const warnings = toRead ? await postWarnings(s.ctx, p) : [];
  const metaState = waiting ? (await getMetaStatus(s.ctx, p.establishmentId)).state : "connected";
  // Annoncer une fermeture ce jour-là est normal ; pour tout le reste, le dire avant que les clients se déplacent (C04-307).
  // Date déjà passée : elle partirait aujourd'hui.
  const planned = parisDay(p.scheduledAt),
    day = planned < today ? today : planned;
  const closed =
    toRead && p.source !== "fermeture" && !announcesClosure(p.caption)
      ? (await closedDays(s.ctx.organizationId, p.establishmentId, day, day, db)).length > 0
      : false;
  const targets = copyable ? await copyTargets(s.ctx, p.establishmentId) : [];
  return (
    <>
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        eyebrow={`Réseaux sociaux · ${sourceText(p.source)}`}
        title={p.visual?.title ?? "Publication"}
        meta={`${frLongDay(parisDay(p.scheduledAt), today)} à ${parisTime(p.scheduledAt)} · ${p.networks.map(networkLabel).join(" + ")}`}
        actions={
          manage ? <Gestes p={p} editable={editable} late={late} online={online} missing={missing} /> : undefined
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.status === "planifie" && p.lastError === AWAITING_ACCESS && <Badge>en attente d&apos;accès Meta</Badge>}
      </div>
      <NotLinked network={p.networks[0] === "facebook" ? "facebook" : "instagram"} state={metaState} />
      <Avertissements
        p={p}
        warnings={warnings}
        closed={closed ? (planned < today ? "aujourd'hui" : "ce jour-là") : null}
      />
      {manage && <ImageRenderer items={pending} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Visuel p={p} online={online} />
        <Reglages p={p} editable={editable} />
        {manage && !editable && modifiableSurFacebook(p) && <EnLigneFacebook p={p} />}
      </div>
      {targets.length > 0 && <Recopie id={p.id} targets={targets} />}
    </>
  );
}
