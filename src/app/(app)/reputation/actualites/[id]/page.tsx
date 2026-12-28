import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { alerteDatePassee } from "@/lib/social/date-passee";
import { frLongDay } from "@/lib/social/rules";
import {
  CTA_LABELS,
  EDITABLE,
  TOPIC_LABELS,
  sourceLabel,
  postStatus,
  type GooglePostStatus,
} from "@/lib/google-posts/rules";
import { announcesClosure } from "@/lib/social/deja-dit";
import { GooglePostError } from "@/lib/services/marketing/google-posts-commun";
import { accessState, publishReadiness } from "@/lib/services/marketing/google-posts-reglages";
import { googlePostPhotos } from "@/lib/services/marketing/google-posts-visuels";
import { getGooglePost } from "@/lib/services/marketing/google-posts";
import { db } from "@/lib/db/pool";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, PageHeader } from "@/components/ui/primitives";
import { Alertes, Apercu, Contenu, Gestes, Pourquoi } from "./actualite-parties";

export const metadata: Metadata = { title: "Actualité Google" };
export const dynamic = "force-dynamic";
export default async function GooglePostPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const p = await getGooglePost(s.ctx, (await params).id).catch((e) => {
    if (e instanceof GooglePostError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }); // v0.412, BUG-002
  const manage = hasPermission(s.ctx, "reviews.manage");
  const editable = manage && EDITABLE.includes(p.status as GooglePostStatus);
  const library = editable ? await googlePostPhotos(s.ctx, p.establishmentId, p.photoMediaId) : null;
  // Photo retirée depuis de Mes photos : encore sur cette actualité, elle reste visible et choisie.
  if (library && p.photoMediaId && !library.photos.some((x) => x.id === p.photoMediaId))
    library.photos.unshift({ id: p.photoMediaId, title: "Photo actuelle" });
  const st = postStatus(p);
  const ready = publishReadiness(await accessState(s.ctx.organizationId, p.establishmentId));
  const today = todayParis();
  const past = EDITABLE.includes(p.status as GooglePostStatus) ? alerteDatePassee(p.summary, p.day, today) : null;
  // Annoncer une fermeture ce jour-là est normal ; pour tout le reste, le dire avant que les clients se déplacent (C04-342).
  const closed =
    EDITABLE.includes(p.status as GooglePostStatus) && p.source !== "horaires" && !announcesClosure(p.summary)
      ? (await closedDays(s.ctx.organizationId, p.establishmentId, p.day, p.day, db)).length > 0
      : false;
  return (
    <>
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        eyebrow={`Actualités Google · ${p.establishmentName} · ${sourceLabel(p.source)}`}
        title={`Actualité du ${frLongDay(p.day, today)} à ${p.time}`}
        meta={`${TOPIC_LABELS[p.topicType as "STANDARD"] ?? p.topicType}${p.ctaType ? ` · bouton « ${CTA_LABELS[p.ctaType as "BOOK"] ?? p.ctaType} »` : ""}`}
        actions={manage ? <Gestes p={p} editable={editable} ready={ready} /> : undefined}
      />
      {sp.ok === "1" && p.status === "planifie" && (
        <div className="mb-4">
          <Alert tone="success" title="Actualité enregistrée et planifiée." />
        </div>
      )}
      {closed && (
        <div className="mb-4" data-gpost-closed>
          <Alert tone="warning" title="Le restaurant est noté fermé ce jour-là.">
            Vérifiez que l&apos;actualité n&apos;invite pas à venir ce jour-là, ou changez sa date.
          </Alert>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.generator === "ia" && <Badge tone="accent">Proposée par l&apos;IA</Badge>}
        {p.generator === "modele" && <Badge>Modèle ALTAIR (sans IA)</Badge>}
        {p.generator === "humain" && <Badge>Écrite à la main</Badge>}
      </div>
      <Alertes p={p} ready={ready} past={past} editable={editable} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Contenu
          p={p}
          correct={manage && ready.ready && p.status === "publie" && !!p.googleName}
          library={
            library && {
              ...library,
              chosen: p.photoMediaId,
              asked: false,
              canAdd: hasPermission(s.ctx, "marketing.manage"),
            }
          }
        />
        <div className="space-y-4">
          <Apercu p={p} />
          <Pourquoi p={p} today={today} />
        </div>
      </div>
    </>
  );
}
