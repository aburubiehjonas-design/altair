/**
 * Écrans Instagram et Facebook du module Marketing (v0.449) : un même jeu d'écrans, filtré sur un réseau.
 * Publications (semaine), Programmer (photo, carrousel, story), Mes photos (photothèque commune avec Google),
 * Statistiques, Profil (Instagram, lecture seule) ou Ma page (Facebook, modifiable), Connexion et automatique.
 */
import { trouveMots } from "@/lib/format/sans-accent";
import { PhotoSearch, photoQuery } from "@/components/social/photo-search";
import { apercu } from "@/lib/format/apercu";
import { Suspense } from "react";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { versionPublication } from "@/lib/marketing/version-vue";
import { isCalendarDay } from "@/lib/format/date-heure";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Img } from "@/components/ui/img";
import { requestNow } from "@/lib/request-now";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import type { requirePage } from "@/lib/auth/session";

type Session = Awaited<ReturnType<typeof requirePage>>;
import {
  POST_KINDS,
  SOCIAL_NETWORKS,
  LATE_APPROVAL_CONFIRM,
  SOCIAL_STATUSES,
  STAT_METRICS,
  networkMetrics,
  addDaysIso,
  frLongDay,
  kindLabel,
  nextSlot,
  parisDay,
  parisTime,
  type SocialNetwork,
  type SocialStatus,
} from "@/lib/social/rules";
import { renewalText } from "@/lib/social/renouvellement";
import { PAGE_DAYS, inlineMetaPicture } from "@/lib/social/meta";
import { SocialError } from "@/lib/services/marketing/social-commun";
import {
  getFacebookPage,
  getFacebookRecommendations,
  getInstagramProfile,
  getMetaStatus,
} from "@/lib/services/marketing/social-connexion";
import { getSocialSettings } from "@/lib/services/marketing/social-reglages";
import { listPosts, socialStats } from "@/lib/services/marketing/social";
import { postsNeedingImage, socialPhotoLibrary } from "@/lib/services/marketing/social-images";
import { getSocialAuto } from "@/lib/services/marketing/social-auto";
import { todayParis } from "@/lib/web/scope";
import { ScopeFilter } from "@/components/shell/period-filter";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  buttonClass,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "@/app/(app)/scope-data";
import {
  approvePostAction,
  cancelPostAction,
  chooseMetaPageAction,
  connectMetaAction,
  disconnectMetaAction,
  saveFacebookPageAction,
  schedulePhotoAction,
  scheduleVideoAction,
} from "@/app/(app)/reseaux-sociaux/actions";
import { ImageRenderer } from "@/app/(app)/reseaux-sociaux/image-renderer";
import { GooglePhotoUpload } from "@/app/(app)/reputation/photos/upload";
import { Pager } from "@/components/ui/pager";
import { nombre } from "@/lib/format/nombre";
import { photoSubject } from "@/lib/google-posts/rules";
import { pluriel } from "@/lib/format/pluriel";
import { newestUnusedFirst, nextThenNewest, photoPage } from "@/lib/social/photo-order";
import { PhotoPicker } from "@/components/social/photo-picker";
import { CancelledPosts } from "@/components/social/cancelled-posts";
import { cancelledPosts } from "@/lib/services/marketing/social-remettre";
import { FailedPosts, PostsToCheck, RemovedPosts, WaitingPosts } from "@/components/social/failed-posts";
import { LATE_APPROVAL_DAYS, failedPosts } from "@/lib/services/marketing/social-suivi";
import { CaptionField } from "@/components/social/caption-field";
import { MonthCalendar } from "@/components/social/month-calendar";
import { monthGrid, monthName, monthOf, shiftMonth } from "@/lib/social/month";
import { socialInsights } from "@/lib/services/marketing/social-insights";
import { VideoUpload } from "@/components/social/video-upload";
import { lireMessage } from "@/lib/web/message-signe";
import { dateFr } from "@/lib/format/premier-du-mois";

type SP = Record<string, string | string[] | undefined>;
const LABEL: Record<SocialNetwork, string> = { instagram: "Instagram", facebook: "Facebook" };
const base = (n: SocialNetwork) => `/${n}`;
/** Réglages › Connexions (v0.569) : seul endroit où Google, Facebook et Instagram se relient. */
export const CONNECTIONS_PATH = "/administration/connexions";
const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10";
const area = "min-h-32 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const box = "h-5 w-5 shrink-0";

/** Une publication se programme sans limite de date : au-delà de 60 jours, l'écran la disait « Aucune » (C12-306). */
const PLANNED_AHEAD_DAYS = 3650;
function monday(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  return addDaysIso(day, -((d.getUTCDay() + 6) % 7));
}

/** Établissement affiché (un seul à la fois) et sélecteur quand il y en a plusieurs. */
export async function oneEstablishment(s: Session, sp: SP, action: string) {
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const filter =
    scope.establishments.length > 1 ? (
      // Ces écrans ne dépendent d'aucune période : « Du / Au » n'y changeait rien et prenait un tiers du téléphone.
      <EstablishmentPicker action={action} establishments={scope.establishments} selected={est.id} />
    ) : undefined;
  return { scope, est, filter };
}

/** Bandeau quand rien n'est relié : un seul lien, vers Connexion. */
export function NotLinked({
  network,
  state,
  manque = "rien n'est publié",
}: {
  network: SocialNetwork;
  state: string;
  /** Ce que la page ne peut pas faire : sur une page de lecture, « rien n'est publié » ne voulait rien dire. */
  manque?: string;
}) {
  if (state === "connected") return null;
  return (
    <div className="mb-4" data-meta-awaiting>
      <Alert
        tone={state === "error" ? "danger" : "warning"}
        title={
          state === "choose"
            ? "Choisissez votre page Facebook."
            : state === "error"
              ? `${LABEL[network]} : connexion en erreur, rien ne se publie. Reliez de nouveau.`
              : `${LABEL[network]} pas encore relié : ${manque}.`
        }
      >
        <Link href={CONNECTIONS_PATH} className="underline">
          Relier dans Réglages › Connexions
        </Link>
      </Alert>
    </div>
  );
}

type Post = Awaited<ReturnType<typeof listPosts>>[number];
const thumbUrl = (p: Post) =>
  p.kind === "reel"
    ? null
    : p.mediaIds.length
      ? `/media/${p.mediaIds[0]}?vignette=1`
      : p.hasImage
        ? `/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`
        : null;

function Thumb({ p }: { p: Post }) {
  const src = thumbUrl(p);
  if (p.kind === "reel")
    return (
      <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-surface-3 text-center text-xs font-semibold text-muted">
        Vidéo
      </span>
    );
  return src ? (
    <Img src={src} alt="" className="aspect-square w-full rounded-lg object-cover" loading="lazy" />
  ) : (
    <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-surface-3 text-center text-xs text-muted">
      image à préparer
    </span>
  );
}

/* ──────────────── Publications ──────────────── */

/** Nombre d'abonnés, lu en direct. */
async function Followers({
  s,
  network,
  establishmentId,
  linked,
}: {
  s: Session;
  network: SocialNetwork;
  establishmentId: string;
  linked: boolean;
}) {
  let followers: number | null = null;
  if (linked) {
    try {
      const read = network === "instagram" ? getInstagramProfile : getFacebookPage;
      followers = (await read(s.ctx, establishmentId))?.followers ?? null;
    } catch (e) {
      if (!(e instanceof SocialError)) throw e;
    }
  }
  if (followers !== null) return nombre(followers);
  return (
    <span data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR." className="text-sm font-normal text-muted">
      Donnée manquante
    </span>
  );
}

export async function NetworkHome({ s, network, sp }: { s: Session; network: SocialNetwork; sp: SP }) {
  const { scope, est, filter } = await oneEstablishment(s, sp, base(network));
  const manage = hasPermission(s.ctx, "marketing.manage");
  const today = todayParis();
  const w = typeof sp.w === "string" && isCalendarDay(sp.w) ? monday(sp.w) : monday(today);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(w, i));
  // Vue du mois (audit 360°, 23/12) : même écran, « Semaine » ou « Mois ».
  const byMonth = sp.vue === "mois";
  const month = monthOf(sp.m, today);
  const range = byMonth ? monthGrid(month) : days;
  const [all, openAll, meta, pending, lib, stats, failedAll, cancelledAll] = await Promise.all([
    listPosts(s.ctx, [est.id], range[0]!, range.at(-1)!),
    listPosts(s.ctx, [est.id], addDaysIso(today, -LATE_APPROVAL_DAYS), addDaysIso(today, PLANNED_AHEAD_DAYS)),
    getMetaStatus(s.ctx, est.id),
    manage ? postsNeedingImage(s.ctx, [est.id]) : Promise.resolve([]),
    socialPhotoLibrary(s.ctx, est.id),
    socialStats(s.ctx, [est.id], addDaysIso(today, -29), today, network),
    failedPosts(s.ctx, est.id, requestNow()),
    manage ? cancelledPosts(s.ctx, est.id, requestNow()) : Promise.resolve([]),
  ]);
  const posts = all.filter((p) => p.networks.includes(network));
  const open = openAll.filter((p) => p.networks.includes(network));
  const isLate = (p: Post) => p.scheduledAt.getTime() < requestNow().getTime();
  const upcoming = open.filter((p) => !isLate(p));
  // Heure passée comprise : elle était comptée sur « Aujourd'hui » sans être montrée ici.
  const toApprove = open.filter((p) => p.status === "a_valider");
  const waiting = open.filter((p) => p.status === "planifie" && isLate(p));
  // Une semaine après le constat, l'information reste sur la publication seulement.
  const removed = open.filter((p) => {
    const at = p.external[network]?.retiree;
    return !!at && requestNow().getTime() - Date.parse(at) < 7 * 86_400_000;
  });
  const failed = failedAll.filter((p) => p.networks.includes(network));
  const next = upcoming.find((p) => p.status === "planifie");
  const views = stats.figures.find((f) => f.key === (network === "instagram" ? "social.views" : "social.reach"));
  const handle = network === "instagram" ? (meta.igUsername ? `@${meta.igUsername}` : null) : meta.pageName;
  const q = scope.establishments.length > 1 ? `&e=${est.id}` : "";
  const kpi = "rounded-2xl border border-border bg-surface p-4";
  return (
    <>
      <FreshMarketing />
      <PageHeader
        eyebrow={`Marketing · ${LABEL[network]}`}
        title={LABEL[network]}
        description={
          meta.state === "connected" ? (
            <>
              {handle ?? "Relié"} · <Badge tone="success">Relié</Badge>
            </>
          ) : meta.state === "error" ? (
            <>
              {handle && <>{handle} · </>}
              <Badge tone="danger">Connexion perdue</Badge>
            </>
          ) : (
            "Pas encore relié"
          )
        }
        actions={filter}
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Publication programmée." />
        </div>
      )}
      <NotLinked network={network} state={meta.state} />
      {manage && <ImageRenderer items={pending} />}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-network-kpis>
        <div className={kpi}>
          <p className="text-xs text-muted">Prochaine publication</p>
          <p className="mt-1 text-lg font-bold">
            {next
              ? `${frLongDay(next.day, today)
                  .split(" ")
                  .slice(0, next.day > addDaysIso(today, 330) ? 4 : 3)
                  .join(" ")} ${next.time}`
              : "Aucune"}
          </p>
        </div>
        <div className={kpi}>
          <p className="text-xs text-muted">{network === "instagram" ? "Vues (30 j)" : "Personnes touchées (30 j)"}</p>
          <p className="mt-1 text-2xl font-bold">
            {views?.value ? (
              nombre(Number(views.value))
            ) : (
              <span
                data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR."
                className="text-sm font-normal text-muted"
              >
                Donnée manquante
              </span>
            )}
          </p>
        </div>
        <div className={kpi}>
          <p className="text-xs text-muted">Abonnés</p>
          <p className="mt-1 text-2xl font-bold">
            {/* Lu en direct chez Meta : l'écran s'affiche sans l'attendre, un Meta lent le bloquait 20 secondes (tour 39). */}
            <Suspense fallback={<span className="text-sm font-normal text-muted">Lecture…</span>}>
              <Followers s={s} network={network} establishmentId={est.id} linked={meta.state === "connected"} />
            </Suspense>
          </p>
        </div>
        <div className={kpi}>
          <p className="text-xs text-muted">Photos jamais publiées</p>
          <p className="mt-1 text-2xl font-bold">{nombre(lib.unused)}</p>
          <p className="text-xs text-muted">sur {nombre(lib.photos.length)}</p>
        </div>
      </div>
      <FailedPosts posts={failed} today={today} />
      <WaitingPosts posts={waiting} today={today} />
      <RemovedPosts posts={removed} today={today} reseau={LABEL[network]} />
      <PostsToCheck posts={upcoming.filter((p) => p.status === "planifie" || p.status === "a_valider")} today={today} />
      {toApprove.length > 0 && (
        <Card className="mb-4" data-to-approve>
          <CardTitle>À valider ({toApprove.length})</CardTitle>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
            {toApprove.map((p) => (
              <div key={p.id} className="space-y-1">
                <Link
                  href={`/reseaux-sociaux/${p.id}`}
                  aria-label={`Ouvrir la publication du ${frLongDay(p.day, today)} à ${p.time}`}
                >
                  <Thumb p={p} />
                </Link>
                <p className="text-xs text-muted">
                  {frLongDay(p.day, today)} {p.time}
                </p>
                {isLate(p) && (
                  <p className="text-xs font-medium text-warning">Heure passée : validée, elle part tout de suite.</p>
                )}
                {manage && (
                  <div className="flex gap-1">
                    <ActionForm
                      action={approvePostAction}
                      hidden={{ id: p.id, vue: versionPublication(p) }}
                      submit="Valider"
                      pending="…"
                      confirm={isLate(p) ? LATE_APPROVAL_CONFIRM : undefined}
                      buttonClass={small}
                      className="space-y-0"
                    />
                    <ActionForm
                      action={cancelPostAction}
                      hidden={{ id: p.id }}
                      submit="Écarter"
                      pending="…"
                      confirm="Écarter cette publication ? Elle ne partira pas. Ce qui est déjà en ligne y reste."
                      buttonClass={`${small} text-danger`}
                      className="space-y-0"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Link
            href={
              byMonth
                ? `${base(network)}?vue=mois&m=${shiftMonth(month, -1)}${q}`
                : `${base(network)}?w=${addDaysIso(w, -7)}${q}`
            }
            className={small}
            aria-label={byMonth ? "Mois précédent" : "Semaine précédente"}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Link>
          <p className="text-sm font-semibold first-letter:uppercase">
            {byMonth ? monthName(month) : w === monday(today) ? "Cette semaine" : `Semaine du ${frLongDay(w, today)}`}
          </p>
          <Link
            href={
              byMonth
                ? `${base(network)}?vue=mois&m=${shiftMonth(month, 1)}${q}`
                : `${base(network)}?w=${addDaysIso(w, 7)}${q}`
            }
            className={small}
            aria-label={byMonth ? "Mois suivant" : "Semaine suivante"}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          <nav
            aria-label="Affichage"
            className="flex overflow-hidden rounded-btn border border-border"
            data-view-switch
          >
            {(
              [
                [
                  "Semaine",
                  `${base(network)}?w=${!byMonth ? w : month === today.slice(0, 7) ? today : `${month}-01`}${q}`,
                  !byMonth,
                ],
                [
                  "Mois",
                  `${base(network)}?vue=mois&m=${byMonth ? month : (w === monday(today) ? today : w).slice(0, 7)}${q}`,
                  byMonth,
                ],
              ] as const
            ).map(([label, href, on]) => (
              <Link
                key={label}
                href={href}
                aria-current={on ? "page" : undefined}
                className={`inline-flex h-11 items-center px-3 text-sm font-semibold lg:h-9 ${on ? "bg-accent-soft text-accent" : "bg-surface text-muted hover:bg-surface-2"}`}
              >
                {label}
              </Link>
            ))}
          </nav>
          {manage && (
            <div className="ml-auto flex flex-wrap gap-2">
              {POST_KINDS.map((k) => (
                <Link key={k.code} href={`${base(network)}/programmer?type=${k.code}${q}`} className={small}>
                  {k.label}
                </Link>
              ))}
              <Link href={`${base(network)}/programmer${q ? `?${q.slice(1)}` : ""}`} className={primary}>
                + Programmer
              </Link>
            </div>
          )}
        </div>
        {byMonth ? (
          <MonthCalendar
            month={month}
            today={today}
            posts={posts.map((p) => ({
              id: p.id,
              day: p.day,
              time: p.time,
              status: p.status,
              kind: p.kind,
              caption: p.caption,
              visualTitle: p.visualTitle,
              thumb: thumbUrl(p),
            }))}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7" data-calendar>
            {days.map((d) => {
              const list = posts.filter((p) => p.day === d);
              return (
                <section key={d} aria-label={frLongDay(d, today)}>
                  <h2 className={`mb-1 text-xs capitalize ${d === today ? "font-bold text-accent" : "text-muted"}`}>
                    {new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", {
                      weekday: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })}
                  </h2>
                  <div className="space-y-2">
                    {list.map((p) => {
                      const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status };
                      return (
                        <Link
                          key={p.id}
                          href={`/reseaux-sociaux/${p.id}`}
                          className="block hover:opacity-90"
                          data-post={p.visualTitle ?? p.id}
                          data-post-status={p.status}
                        >
                          <Thumb p={p} />
                          <span className="block text-xs text-muted">
                            {p.time} · {p.kind === "post" ? "" : `${kindLabel(p.kind).toLowerCase()}, `}
                            {st.label.toLowerCase()}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
        {!byMonth && posts.length === 0 && <p className="mt-3 text-sm text-muted">Rien cette semaine.</p>}
      </Card>
      <CancelledPosts posts={cancelledAll.filter((p) => p.networks.includes(network))} today={today} />
      <p className="mt-3 text-xs">
        <Link href={`/reseaux-sociaux/idees?e=${est.id}`} className="text-accent underline underline-offset-2">
          Idées et meilleurs horaires
        </Link>
      </p>
    </>
  );
}

/* ──────────────── Programmer ──────────────── */

export async function NetworkSchedule({ s, network, sp }: { s: Session; network: SocialNetwork; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, `${base(network)}/programmer`);
  const kind = POST_KINDS.some((k) => k.code === sp.type)
    ? (sp.type as "post" | "carrousel" | "story" | "reel")
    : "post";
  const reel = kind === "reel";
  const ideaKey = typeof sp.idee === "string" && !reel && kind !== "story" ? sp.idee : null;
  const [lib, settings, meta, idea] = await Promise.all([
    socialPhotoLibrary(s.ctx, est.id),
    getSocialSettings(s.ctx, est.id),
    getMetaStatus(s.ctx, est.id),
    // « Préparer » depuis Idées et horaires : la légende et la photo proposées sont déjà en place, à relire.
    ideaKey
      ? socialInsights(s.ctx, est.id).then((r) => r.ideas.find((i) => i.key === ideaKey) ?? null)
      : Promise.resolve(null),
  ]);
  // « Publier » depuis Mes photos : la photo touchée, même ancienne et hors du choix proposé.
  const asked = typeof sp.photo === "string" && !reel ? lib.photos.find((p) => p.id === sp.photo) : undefined;
  const ideaPhoto = asked ?? lib.photos.find((p) => p.id === idea?.mediaId);
  const choices = newestUnusedFirst(lib.photos);
  const pickable = ideaPhoto ? [ideaPhoto, ...choices.filter((p) => p.id !== ideaPhoto.id)] : choices;
  const slot = nextSlot(new Date(requestNow().getTime() + 15 * 60_000), "12:00");
  const tab = (on: boolean) =>
    `inline-flex h-11 items-center rounded-full border px-4 lg:h-10 text-sm font-semibold ${on ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:border-border-strong"}`;
  const q = sp.e ? `&e=${est.id}` : "";
  return (
    <>
      <PageHeader eyebrow={`Marketing · ${LABEL[network]}`} title="Programmer" actions={filter} />
      <NotLinked network={network} state={meta.state} />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Type de publication">
        {POST_KINDS.map((k) => (
          <Link
            key={k.code}
            href={`${base(network)}/programmer?type=${k.code}${q}${asked ? `&photo=${asked.id}` : ""}`}
            aria-current={kind === k.code ? "page" : undefined}
            className={tab(kind === k.code)}
          >
            {k.label}
          </Link>
        ))}
      </nav>
      {idea?.caption && (
        <div className="mb-4" data-from-idea={idea.key}>
          <Alert tone="info" title={idea.title}>
            {ideaPhoto
              ? "La photo du plat et un texte sont proposés : relisez, corrigez, puis programmez."
              : "Un texte est proposé : choisissez la photo, relisez, puis programmez."}
          </Alert>
        </div>
      )}
      <ActionForm
        action={reel ? scheduleVideoAction : schedulePhotoAction}
        hidden={{ establishmentId: est.id, kind, back: `${base(network)}/programmer` }}
        submit="Programmer"
        pending="Programmation…"
        className="space-y-4"
      >
        {reel ? (
          <Card>
            <CardTitle hint="Reel sur Instagram, vidéo sur la page Facebook.">Vidéo</CardTitle>
            <VideoUpload establishmentId={est.id} />
          </Card>
        ) : (
          <Card>
            <CardTitle
              hint={
                (kind === "carrousel"
                  ? "Touchez 2 à 10 photos, dans l'ordre voulu."
                  : "Touchez une photo, ou ajoutez-en une : elle servira aussi à vos autres réseaux.") +
                (network === "instagram" && kind !== "story"
                  ? " Trop haute pour Instagram, une photo est recadrée au centre."
                  : "")
              }
            >
              {kind === "carrousel" ? "Photos" : "Photo"}
            </CardTitle>
            <PhotoPicker
              key={`${kind}:${asked?.id ?? ""}`}
              multiple={kind === "carrousel"}
              establishmentId={est.id}
              total={lib.photos.length}
              initial={ideaPhoto ? [ideaPhoto.id] : []}
              asked={!!asked}
              photos={pickable.map((p) => ({
                id: p.id,
                title: p.title,
                url: `${p.url}?vignette=1`,
                used: !!p.lastUse,
              }))}
            />
          </Card>
        )}
        <Card>
          <fieldset className="mb-3">
            <legend className="mb-1.5 text-meta font-medium text-fg">Réseaux</legend>
            <div className="flex flex-wrap gap-4">
              {SOCIAL_NETWORKS.map((n) => (
                <label key={n.code} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="networks"
                    value={n.code}
                    defaultChecked={n.code === network || settings.networks.includes(n.code)}
                    className={box}
                  />
                  {n.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mb-3">
            <Label htmlFor="scheduledAt" required>
              Date et heure
            </Label>
            <Input
              id="scheduledAt"
              name="scheduledAt"
              type="datetime-local"
              required
              defaultValue={`${parisDay(slot)}T${parisTime(slot)}`}
              className="max-w-64"
            />
          </div>
          {kind === "story" ? (
            <input type="hidden" name="caption" value="" />
          ) : (
            <CaptionField defaultValue={idea?.caption ?? ""} hashtags={settings.hashtags ?? ""} />
          )}
        </Card>
      </ActionForm>
    </>
  );
}

/* ──────────────── Mes photos ──────────────── */

const fmt = dateFr({ day: "numeric", month: "short", timeZone: "Europe/Paris" });

export async function NetworkPhotos({ s, network, sp }: { s: Session; network: SocialNetwork; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, `${base(network)}/photos`);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const [lib, auto] = await Promise.all([socialPhotoLibrary(s.ctx, est.id), getSocialAuto(s.ctx, est.id)]);
  const q = photoQuery(sp.q);
  const found = q ? lib.photos.filter((p) => trouveMots(p.title, q)) : lib.photos;
  const { items, page, pages } = photoPage(nextThenNewest(found), sp.p);
  // « IMG_1234 » : la publication part avec un texte général, et un verre de vin n'est pas reconnu (C04-228).
  const unnamed = lib.photos.filter((p) => !photoSubject(p.title)).length;
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · ${LABEL[network]}`}
        title="Mes photos"
        description="Une base pour tous vos réseaux. Jamais deux fois la même avant les autres."
        actions={filter}
      />
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>
            {nombre(lib.photos.length)} photo{lib.photos.length > 1 ? "s" : ""} · {nombre(lib.unused)} jamais publiée
            {lib.unused > 1 ? "s" : ""}
          </CardTitle>
          {manage ? (
            <GooglePhotoUpload establishmentId={est.id} />
          ) : (
            <p className="text-sm text-muted">Lecture seule.</p>
          )}
          {manage && unnamed > 0 && lienOuvrable(s.ctx, "/reputation/photos") && (
            <p className="mt-3 text-xs text-muted" data-photos-unnamed>
              {pluriel(unnamed, "photo")} sans vrai nom.{" "}
              <Link href={`/reputation/photos?e=${est.id}`} className="text-accent underline underline-offset-2">
                {unnamed > 1 ? "Donnez-leur" : "Donnez-lui"} un nom
              </Link>{" "}
              : ALTAIR écrit un texte plus juste.
            </p>
          )}
        </Card>
        <Card data-photo-auto>
          <CardTitle>Publier automatiquement</CardTitle>
          <p className="mb-3 text-sm">
            {auto.enabled
              ? auto.requireApproval
                ? "Activé : ALTAIR prépare, vous validez."
                : "Activé : les publications partent sans validation."
              : "Désactivé : rien ne part tout seul."}
          </p>
          <Link href={`${base(network)}/automatique?e=${est.id}`} className={buttonClass("secondary")}>
            {manage ? "Régler" : "Voir"}
          </Link>
        </Card>
      </div>
      <PhotoSearch
        page={`${base(network)}/photos`}
        establishmentId={est.id}
        q={q}
        total={lib.photos.length}
        found={found.length}
      />
      {found.length > 0 && (
        <ul
          id="photos"
          className="mt-4 grid scroll-mt-20 grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6"
          data-social-photos
        >
          {items.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-xl border border-border bg-surface">
              <Img
                src={`${p.url}?vignette=1`}
                alt={p.title}
                className="aspect-square w-full object-cover"
                loading="lazy"
              />
              <div className="space-y-1 p-2">
                <p className="truncate text-xs font-medium">{p.title}</p>
                {p.lastUse ? (
                  <Badge tone="neutral">Publiée le {fmt.format(p.lastUse)}</Badge>
                ) : (
                  <Badge tone="success">{p.rank <= 3 ? `Prochaine n° ${p.rank}` : "Jamais publiée"}</Badge>
                )}
                {manage && (
                  <Link
                    href={`${base(network)}/programmer?e=${est.id}&photo=${p.id}`}
                    aria-label={`Publier ${p.title}`}
                    className={`${buttonClass("secondary")} w-full pointer-coarse:h-11`}
                    data-photo-publish
                  >
                    Publier
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager
        page={page}
        pages={pages}
        href={(n) =>
          `${base(network)}/photos?e=${est.id}${q ? `&q=${encodeURIComponent(q)}` : ""}${n > 1 ? `&p=${n}` : ""}#photos`
        }
        label="Pages des photos"
        className="mt-4"
      />
      {manage && lienOuvrable(s.ctx, "/reputation/photos") && (
        <p className="mt-3 text-xs">
          <Link href={`/reputation/photos?e=${est.id}`} className="text-accent underline underline-offset-2">
            Renommer ou retirer une photo
          </Link>
        </p>
      )}
    </>
  );
}

/* ──────────────── Statistiques ──────────────── */

/**
 * Statistiques réunies (v0.569, demande du porteur du 18/12/2026) : Instagram et Facebook sur une seule page, avec le total
 * des deux réseaux puis le détail de chacun. Les onglets « Statistiques » d'Instagram et de Facebook mènent ici.
 */
export async function SocialStatsAll({ s, sp }: { s: Session; sp: SP }) {
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const args = [s.ctx, scope.establishmentIds, scope.period.from, scope.period.to] as const;
  const [all, ig, fb] = await Promise.all([
    socialStats(...args, "all"),
    socialStats(...args, "instagram"),
    socialStats(...args, "facebook"),
  ]);
  const keep = (figs: typeof all.figures, n: SocialNetwork | "all") =>
    figs.filter((f) => (n === "all" ? STAT_METRICS : networkMetrics(n)).some((m) => `social.${m.code}` === f.key));
  const rows = all.posts.flatMap((p) =>
    (["instagram", "facebook"] as const).filter((n) => p.networks.includes(n)).map((n) => ({ p, n })),
  );
  // Rien de publié ni de lu : un seul encadré au lieu d'une vingtaine de « Donnée manquante » (audit Marketing MKA-02).
  const nothing = rows.length === 0 && [...all.figures, ...ig.figures, ...fb.figures].every((f) => f.value === null);
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Réseaux sociaux"
        title="Statistiques"
        description="Instagram et Facebook réunis. Lues chez Meta toutes les 6 heures, pendant 30 jours après chaque publication."
        actions={
          <ScopeFilter
            action="/reseaux-sociaux/statistiques"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {nothing ? (
        <div data-social-empty>
          <EmptyState
            title="Pas encore de statistiques"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {hasPermission(s.ctx, "marketing.manage") && (
                  <Link
                    href={`/instagram/programmer${scope.selection === "all" ? "" : `?e=${scope.selection}`}`}
                    className={buttonClass("secondary", "md")}
                  >
                    Programmer une publication
                  </Link>
                )}
                <LienIci href="/administration/connexions" className={buttonClass("secondary", "md")}>
                  Relier Instagram et Facebook
                </LienIci>
              </div>
            }
          >
            Elles s&apos;affichent ici après vos premières publications sur Instagram ou Facebook (relues chez Meta
            toutes les 6 heures).
          </EmptyState>
        </div>
      ) : (
        <>
          <h2 className="mb-3 text-body font-semibold text-fg">Les deux réseaux</h2>
          <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-3" data-social-figures="all">
            {keep(all.figures, "all").map((f) => (
              <FigureCard key={f.key} figure={f} compact />
            ))}
          </div>
          <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
            {(
              [
                ["instagram", ig],
                ["facebook", fb],
              ] as const
            ).map(([n, st]) => (
              <section key={n} data-social-figures={n}>
                <h2 className="mb-3 text-body font-semibold text-fg">{LABEL[n]}</h2>
                <div className="grid grid-cols-2 gap-2 sm:gap-4">
                  {keep(st.figures, n).map((f) => (
                    <FigureCard key={f.key} figure={f} compact />
                  ))}
                </div>
              </section>
            ))}
          </div>
          {rows.length === 0 ? (
            <EmptyState title="Aucune publication publiée sur la période">
              Choisissez une période plus longue, ou programmez une publication.
            </EmptyState>
          ) : (
            <>
              {/* Au téléphone, une carte par publication : le tableau de huit colonnes défilait sur le côté (C04-027). */}
              <ul className="space-y-2 md:hidden" data-stats-cards>
                {rows.map(({ p, n }) => (
                  <li key={`${p.id}-${n}`} className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
                    <Link href={`/reseaux-sociaux/${p.id}`} className="block text-sm font-semibold hover:text-accent">
                      {p.visualTitle ?? (apercu(p.caption, 40) || kindLabel(p.kind))}
                    </Link>
                    <p className="text-xs text-muted">
                      {LABEL[n]} · {frLongDay(p.day, todayParis())} à {p.time} · {kindLabel(p.kind)}
                    </p>
                    {networkMetrics(n, p.kind).every((m) => !p.stats[n]?.[m.code]) ? (
                      <p className="mt-2 text-xs text-muted">Chiffres : Donnée manquante</p>
                    ) : (
                      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 min-[360px]:grid-cols-3">
                        {STAT_METRICS.filter((m) => networkMetrics(n, p.kind).some((x) => x.code === m.code)).map(
                          (m) => (
                            <div key={m.code} className="min-w-0">
                              <dt className="text-xs text-muted">{m.label}</dt>
                              <dd className="num text-sm font-semibold">
                                {p.stats[n]?.[m.code] ? (
                                  nombre(Number(p.stats[n]![m.code]))
                                ) : (
                                  <span
                                    data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR."
                                    className="text-xs font-normal text-muted"
                                  >
                                    Donnée manquante
                                  </span>
                                )}
                              </dd>
                            </div>
                          ),
                        )}
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
              <Card className="hidden overflow-x-auto p-0 md:block">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Publication</th>
                      <th>Réseau</th>
                      {STAT_METRICS.map((m) => (
                        <th key={m.code} className="text-right">
                          {m.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, n }) => (
                      <tr key={`${p.id}-${n}`}>
                        <td className="min-w-48">
                          <Link href={`/reseaux-sociaux/${p.id}`} className="hover:text-accent">
                            {p.visualTitle ?? (apercu(p.caption, 40) || kindLabel(p.kind))}
                          </Link>
                          <span className="block text-xs text-muted">
                            {frLongDay(p.day, todayParis())} à {p.time} · {kindLabel(p.kind)}
                          </span>
                        </td>
                        <td>{LABEL[n]}</td>
                        {STAT_METRICS.map((m) => (
                          <td key={m.code} className="num text-right">
                            {networkMetrics(n, p.kind).some((x) => x.code === m.code) ? (
                              p.stats[n]?.[m.code] ? (
                                nombre(Number(p.stats[n]![m.code]))
                              ) : (
                                <span
                                  data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR."
                                  className="text-xs text-muted"
                                >
                                  Donnée manquante
                                </span>
                              )
                            ) : (
                              <span className="text-xs text-muted">—</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          )}
        </>
      )}
    </>
  );
}

/* ──────────────── Profil Instagram (lecture seule) ──────────────── */

export async function InstagramProfileView({ s, sp }: { s: Session; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, "/instagram/profil");
  let profile: Awaited<ReturnType<typeof getInstagramProfile>> = null,
    error: string | null = null;
  try {
    profile = await getInstagramProfile(s.ctx, est.id);
  } catch (e) {
    if (e instanceof SocialError) error = e.message;
    else throw e;
  }
  const meta = await getMetaStatus(s.ctx, est.id);
  const picture = await inlineMetaPicture(profile?.picture ?? null);
  return (
    <>
      <PageHeader eyebrow="Marketing · Instagram" title="Profil" actions={filter} />
      <NotLinked network="instagram" state={meta.state} />
      {error && (
        <div className="mb-4">
          <Alert tone="danger" title={error} />
        </div>
      )}
      {profile && (
        <Card className="max-w-2xl" data-instagram-profile>
          <div className="flex items-center gap-4">
            {picture && <Img src={picture} alt="" className="h-16 w-16 rounded-full object-cover" />}
            <div>
              <p className="text-lg font-bold wrap-anywhere">
                {profile.username ? `@${profile.username}` : "Nom du compte : donnée manquante"}
              </p>
              <p className="text-sm text-muted">
                {profile.followers !== null
                  ? pluriel(nombre(profile.followers), "abonné")
                  : "Abonnés : donnée manquante"}{" "}
                ·{" "}
                {profile.posts !== null
                  ? pluriel(nombre(profile.posts), "publication")
                  : "publications : donnée manquante"}
              </p>
            </div>
          </div>
          {profile.name && <p className="mt-3 font-semibold">{profile.name}</p>}
          {profile.biography && <p className="mt-1 whitespace-pre-wrap text-sm">{profile.biography}</p>}
          {profile.website && <p className="mt-1 text-sm text-accent">{profile.website}</p>}
          <div className="mt-4 rounded-xl bg-surface-2 p-3 text-sm">
            <p>Bio et photo : Meta ne permet pas de les changer depuis un logiciel.</p>
            <a
              href={`https://www.instagram.com/${profile.username ?? ""}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${small} mt-2`}
            >
              Ouvrir Instagram
            </a>
          </div>
        </Card>
      )}
    </>
  );
}

/* ──────────────── Ma page Facebook ──────────────── */

const DAY_LABELS: Record<(typeof PAGE_DAYS)[number], string> = {
  mon: "Lundi",
  tue: "Mardi",
  wed: "Mercredi",
  thu: "Jeudi",
  fri: "Vendredi",
  sat: "Samedi",
  sun: "Dimanche",
};

export async function FacebookPageView({ s, sp }: { s: Session; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, "/facebook/page");
  const manage = hasPermission(s.ctx, "marketing.manage");
  let page: Awaited<ReturnType<typeof getFacebookPage>> = null,
    error: string | null = null;
  try {
    page = await getFacebookPage(s.ctx, est.id);
  } catch (e) {
    if (e instanceof SocialError) error = e.message;
    else throw e;
  }
  const meta = await getMetaStatus(s.ctx, est.id);
  const dayValue = (d: string) =>
    [1, 2]
      .map((i) =>
        page?.hours[`${d}_${i}_open`] ? `${page.hours[`${d}_${i}_open`]}-${page.hours[`${d}_${i}_close`] ?? ""}` : "",
      )
      .filter(Boolean)
      .join(" ");
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Facebook"
        title="Ma page"
        description="Modifié ici, changé sur Facebook."
        actions={filter}
      />
      <NotLinked network="facebook" state={meta.state} />
      {error && (
        <div className="mb-4">
          <Alert tone="danger" title={error} />
        </div>
      )}
      {!page && !error && (
        <Card className="max-w-2xl" data-facebook-a-relier>
          <CardTitle>Une fois Facebook relié, tout se change ici</CardTitle>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            <li>La présentation de votre restaurant</li>
            <li>Le téléphone, l&apos;e-mail et le site</li>
            <li>Les horaires de chaque jour</li>
          </ul>
        </Card>
      )}
      {page && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
          <Card data-facebook-page>
            <ActionForm
              action={saveFacebookPageAction}
              hidden={{ establishmentId: est.id }}
              submit="Mettre à jour Facebook"
              pending="Envoi à Facebook…"
              className="space-y-3"
              lus={{
                about: page.about ?? "",
                phone: page.phone ?? "",
                website: page.website ?? "",
                email: page.email ?? "",
                ...Object.fromEntries(PAGE_DAYS.map((d) => [`h_${d}`, dayValue(d)])),
              }}
            >
              <fieldset disabled={!manage} className="space-y-3">
                <div>
                  <Label htmlFor="about">À propos</Label>
                  <textarea id="about" name="about" defaultValue={page.about ?? ""} className={area} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="phone">Téléphone</Label>
                    <Input id="phone" name="phone" defaultValue={page.phone ?? ""} />
                  </div>
                  <div>
                    <Label htmlFor="email">E-mail</Label>
                    <Input id="email" name="email" type="email" defaultValue={page.email ?? ""} />
                  </div>
                </div>
                <div>
                  <Label htmlFor="website">Site</Label>
                  <Input id="website" name="website" defaultValue={page.website ?? ""} placeholder="https://" />
                </div>
                <fieldset>
                  <legend className="mb-1.5 text-meta font-medium text-fg">
                    Horaires (ex. 12:00-14:30 19:00-22:30, vide = fermé)
                  </legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {PAGE_DAYS.map((d) => (
                      <label key={d} className="flex items-center gap-2 text-sm">
                        <span className="w-20 shrink-0">{DAY_LABELS[d]}</span>
                        <Input name={`h_${d}`} defaultValue={dayValue(d)} aria-label={`Horaires ${DAY_LABELS[d]}`} />
                      </label>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-muted">
                    Plus simple : saisissez vos horaires une seule fois dans{" "}
                    <a href={`/referencement?e=${est.id}`} className="underline">
                      Référencement
                    </a>{" "}
                    ; ils partent sur Google et sur cette page.
                  </p>
                </fieldset>
              </fieldset>
            </ActionForm>
          </Card>
          <Card data-facebook-apercu>
            <CardTitle hint="Relu sur Facebook à l'ouverture de cette page">Ce que voient vos clients</CardTitle>
            <p className="whitespace-pre-line text-sm wrap-anywhere">
              {page.about || <span className="text-muted">Présentation non renseignée</span>}
            </p>
            <dl className="mt-4 divide-y divide-border border-y border-border text-sm">
              {(
                [
                  ["Téléphone", page.phone],
                  ["E-mail", page.email],
                  ["Site", page.website],
                ] as const
              ).map(([nom, v]) => (
                <div key={nom} className="flex justify-between gap-4 py-2">
                  <dt className="text-muted">{nom}</dt>
                  <dd className="min-w-0 text-right font-medium wrap-anywhere">
                    {v || <span className="font-normal text-muted">Non renseigné</span>}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-sm font-semibold">Horaires</p>
            {PAGE_DAYS.some((d) => dayValue(d)) ? (
              <dl className="mt-1 text-sm">
                {PAGE_DAYS.map((d) => (
                  <div key={d} className="flex justify-between gap-4 py-1">
                    <dt className="text-muted">{DAY_LABELS[d]}</dt>
                    <dd className={dayValue(d) ? "num text-right font-medium" : "text-right text-muted"}>
                      {dayValue(d).replaceAll(" ", " · ").replaceAll("-", " à ") || "Fermé"}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-1 text-sm text-muted">Non renseignés sur Facebook.</p>
            )}
            {page.link && (
              <a href={page.link} target="_blank" rel="noopener noreferrer" className={`${small} mt-4`}>
                Voir ma page Facebook
              </a>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

/* ──────────────── Connexion et automatique ──────────────── */

/**
 * Relier Facebook et Instagram + publications automatiques. Depuis la v0.569 (demande du porteur, 18/12/2026) affiché dans
 * Réglages › Connexions (`path`, `embedded`) : plus d'onglet « Connexion » dans Instagram ni Facebook.
 */
export async function NetworkConnection({
  s,
  network,
  sp,
  path = CONNECTIONS_PATH,
  embedded = false,
}: {
  s: Session;
  network: SocialNetwork;
  sp: SP;
  path?: string;
  embedded?: boolean;
}) {
  const { scope, est, filter: periodFilter } = await oneEstablishment(s, sp, path);
  // Dans Connexions (v0.634.2) : le seul choix utile est l'établissement, sans période.
  const filter = embedded ? (
    <EstablishmentPicker action={path} establishments={scope.establishments} selected={est.id} />
  ) : (
    periodFilter
  );
  const connect = hasPermission(s.ctx, "connect.manage");
  const meta = await getMetaStatus(s.ctx, est.id);
  const msg = (k: string) => lireMessage(s.user.id, sp[k]);
  const linkHref = `/connect/oauth/meta?etablissement=${est.id}&retour=${encodeURIComponent(path)}`;
  return (
    <>
      {embedded ? (
        filter && <div className="mb-4">{filter}</div>
      ) : (
        <PageHeader eyebrow={`Marketing · ${LABEL[network]}`} title="Connexion" actions={filter} />
      )}
      {msg("meta_relie") && (
        <div className="mb-4">
          <Alert tone="success" title={msg("meta_relie")!} />
        </div>
      )}
      {msg("meta_erreur") && (
        <div className="mb-4">
          <Alert tone="danger" title={msg("meta_erreur")!} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-4">
        <Card data-meta-connection>
          {!embedded && <CardTitle>Facebook et Instagram</CardTitle>}
          {meta.state === "connected" && (
            <p className="mb-3 text-sm">
              <Badge tone="success">Relié</Badge> {meta.pageName}
              {meta.igUsername ? <> · @{meta.igUsername}</> : " · aucun Instagram pro relié à la page"}
            </p>
          )}
          {meta.refused && (
            <div className="mb-3" data-meta-refused>
              <Alert tone="warning" title={`Facebook n'a pas autorisé ALTAIR à\u00a0: ${meta.refused}.`}>
                {connect
                  ? "Touchez « Relier de nouveau » et laissez toutes les cases cochées."
                  : "Prévenez la direction."}
              </Alert>
            </div>
          )}
          {meta.renewal && (
            <div className="mb-3" data-meta-renewal>
              <Alert tone={meta.renewal.expired ? "danger" : "warning"} title={`${renewalText(meta.renewal)}.`}>
                {connect ? "Touchez « Relier de nouveau », une minute suffit." : "Prévenez la direction."}
              </Alert>
            </div>
          )}
          {meta.state === "awaiting" && (
            <p className="mb-3 text-sm" data-meta-state="awaiting">
              <Badge>Non relié</Badge> rien n'est publié tant que la page n'est pas reliée
            </p>
          )}
          {meta.state !== "connected" && (
            <p className="mb-3 text-sm text-muted" data-meta-review>
              En attente de l'accord de Meta : tant que Meta n'a pas validé ALTAIR, seuls les comptes de test peuvent
              relier leur page.
            </p>
          )}
          {meta.state === "error" && (
            <div className="mb-3">
              <Alert tone="danger" title={`Refusé par Meta : ${meta.lastError ?? "erreur"}`} />
            </div>
          )}
          {meta.state === "choose" && connect && (
            <div className="mb-3 space-y-2" data-meta-choose>
              <p className="text-sm font-semibold">Quelle page ?</p>
              {meta.choices.map((c) => (
                <ActionForm
                  key={c.id}
                  action={chooseMetaPageAction}
                  hidden={{ establishmentId: est.id, pageId: c.id }}
                  submit={c.igUsername ? `${c.name} · @${c.igUsername}` : c.name}
                  buttonClass={small}
                  className="space-y-0"
                />
              ))}
            </div>
          )}
          {connect ? (
            meta.appReady ? (
              <a href={linkHref} className={primary} data-meta-link>
                {meta.state === "connected" ? "Relier de nouveau" : "Relier Facebook et Instagram"}
              </a>
            ) : (
              <p className="text-sm text-muted">{meta.appReason}</p>
            )
          ) : (
            <p className="text-sm text-muted">Seul un propriétaire ou un administrateur peut relier la page.</p>
          )}
          {connect && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-muted">Relier avec un code fourni par Meta</summary>
              <ActionForm
                action={connectMetaAction}
                hidden={{ establishmentId: est.id }}
                submit="Relier la page"
                pending="Vérification auprès de Meta…"
                reset
                className="mt-2 space-y-2"
              >
                <div>
                  <Label htmlFor="pageId" required>
                    Identifiant de la page
                  </Label>
                  <Input id="pageId" name="pageId" inputMode="numeric" required autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="token" required>
                    Clé d&apos;accès de la page
                  </Label>
                  <Input id="token" name="token" type="password" required autoComplete="off" />
                </div>
              </ActionForm>
            </details>
          )}
          {connect && meta.state !== "awaiting" && (
            <ActionForm
              action={disconnectMetaAction}
              hidden={{ establishmentId: est.id }}
              submit="Délier"
              confirm="Délier Facebook et Instagram ? Les publications prévues ne partiront plus tant qu'un compte n'est pas relié. ALTAIR efface sa clé ; l'autorisation reste notée chez Facebook, où vous pouvez aussi la retirer dans vos réglages."
              buttonClass={`${small} mt-3 text-danger`}
              className="space-y-0"
            />
          )}
        </Card>
      </div>
    </>
  );
}

/**
 * Avis Facebook (v0.698) : recommandations de la page reliée, lues en direct. Facebook ne donne plus d'étoiles
 * (recommande ou ne recommande pas) : rien n'est converti en note, rien n'entre dans la moyenne des avis.
 */
export async function FacebookReviewsView({ s, sp }: { s: Session; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, "/facebook/avis");
  const meta = await getMetaStatus(s.ctx, est.id);
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Facebook"
        title="Avis Facebook"
        description="Facebook n'accepte les réponses que chez lui : le bouton ouvre votre page."
        actions={filter}
      />
      <NotLinked network="facebook" state={meta.state} manque="aucun avis à lire" />
      <Suspense
        key={est.id}
        fallback={
          <p role="status" className="text-sm text-muted">
            Lecture des avis sur Facebook…
          </p>
        }
      >
        <FacebookReviewList s={s} establishmentId={est.id} />
      </Suspense>
    </>
  );
}

async function FacebookReviewList({ s, establishmentId }: { s: Session; establishmentId: string }) {
  const r = await getFacebookRecommendations(s.ctx, establishmentId);
  const items = r?.items ?? [];
  const pos = items.filter((x) => x.type === "positive").length,
    neg = items.filter((x) => x.type === "negative").length;
  const day = (iso: string) => parisDay(new Date(iso)).split("-").reverse().join("/");
  return (
    <>
      {r?.error && (
        <div className="mb-4">
          <Alert tone="warning" title={r.error} />
        </div>
      )}
      {r && !r.error && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:max-w-md" data-fb-split>
            <Card>
              <p className="text-sm text-muted">Recommandent</p>
              <p className="num text-2xl font-semibold text-success">{pos}</p>
            </Card>
            <Card>
              <p className="text-sm text-muted">Ne recommandent pas</p>
              <p className="num text-2xl font-semibold text-danger">{neg}</p>
            </Card>
          </div>
          <Card data-fb-reviews>
            <CardTitle hint={items.length >= 50 ? "les 50 plus récentes" : undefined}>
              Ce que disent vos clients sur Facebook
            </CardTitle>
            {items.length === 0 ? (
              <p className="text-sm text-muted">Aucune recommandation sur la page pour le moment.</p>
            ) : (
              <ul className="divide-y divide-border">
                {items.map((x, i) => (
                  <li key={`${x.createdAt}-${i}`} className="py-3 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      {x.type === "positive" ? (
                        <Badge tone="success">Recommande</Badge>
                      ) : x.type === "negative" ? (
                        <Badge tone="danger">Ne recommande pas</Badge>
                      ) : null}
                      {x.rating !== null && (
                        <span role="img" aria-label={`${x.rating} sur 5`}>
                          {"★".repeat(x.rating)}
                        </span>
                      )}
                      <span className="text-xs text-muted">{day(x.createdAt)}</span>
                    </p>
                    <p dir="auto" className="mt-1 whitespace-pre-line">
                      {x.text ?? <span className="text-muted">Sans texte</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <a
              href={`https://www.facebook.com/${r.pageId}/reviews`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline lg:min-h-0"
            >
              Répondre sur Facebook
            </a>
          </Card>
        </>
      )}
    </>
  );
}
