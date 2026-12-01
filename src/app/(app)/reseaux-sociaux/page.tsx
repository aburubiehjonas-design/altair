import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SOCIAL_STATUSES, addDaysIso, frLongDay, networkLabel, type SocialStatus } from "@/lib/social/rules";
import { getMetaStatus, listPosts, postsNeedingImage, sourceText } from "@/lib/services/social";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { approvePostAction, cancelPostAction } from "./actions";
import { ImageRenderer } from "./image-renderer";

export const metadata: Metadata = { title: "Réseaux sociaux" };
const small = "inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-8 lg:text-xs";

/** Lundi de la semaine d'un jour (AAAA-MM-JJ). */
function monday(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  return addDaysIso(day, -((d.getUTCDay() + 6) % 7));
}

type Post = Awaited<ReturnType<typeof listPosts>>[number];

function PostCard({ p, manage, showEst }: { p: Post; manage: boolean; showEst: boolean }) {
  const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status, tone: "neutral" as const };
  const waiting = p.status === "planifie" && p.lastError;
  return (
    <div className="rounded-xl border border-border bg-surface p-2" data-post={p.visualTitle ?? p.id} data-post-status={p.status}>
      <Link href={`/reseaux-sociaux/${p.id}`} className="flex gap-2 hover:text-accent">
        {p.hasImage
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={`/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
          : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-center text-[11px] leading-tight text-muted">image à préparer</span>}
        <span className="min-w-0">
          <span className="block text-xs font-semibold">{p.time} · {p.networks.map(networkLabel).join(" + ")}</span>
          <span className="line-clamp-2 block text-sm">{p.visualTitle ?? p.caption.slice(0, 60)}</span>
          <span className="block text-[11px] text-muted">{sourceText(p.source)}{showEst ? ` · ${p.establishmentName}` : ""}</span>
        </span>
      </Link>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <Badge tone={st.tone}>{st.label}</Badge>
        {waiting && <Badge tone="neutral" title={p.lastError ?? undefined}>en attente d&apos;accès</Badge>}
        {p.warnings.length > 0 && <Badge tone="warning" title={p.warnings.join(" ")}>à espacer</Badge>}
      </div>
      {p.warnings.length > 0 && <p className="mt-1 text-[11px] text-warning" data-post-warning>{p.warnings.join(" ")}</p>}
      {manage && p.status === "a_valider" && (
        <div className="mt-2 flex gap-2">
          <ActionForm action={approvePostAction} hidden={{ id: p.id }} submit="Valider" pending="…" buttonClass={small} className="space-y-0" />
          <ActionForm action={cancelPostAction} hidden={{ id: p.id }} submit="Écarter" pending="…" confirm="Écarter cette publication ?" buttonClass={`${small} text-danger`} className="space-y-0" />
        </div>
      )}
    </div>
  );
}

export default async function SocialCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const today = todayParis();
  const w = typeof sp.w === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.w) ? monday(sp.w) : monday(today);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(w, i));
  const [posts, upcoming, statuses, pending] = await Promise.all([
    listPosts(s.ctx, scope.establishmentIds, w, days[6]!),
    listPosts(s.ctx, scope.establishmentIds, today, addDaysIso(today, 60)),
    Promise.all(scope.establishmentIds.map(async (id) => ({ id, ...(await getMetaStatus(s.ctx, id)) }))),
    manage ? postsNeedingImage(s.ctx, scope.establishmentIds) : Promise.resolve([]),
  ]);
  const toApprove = upcoming.filter((p) => p.status === "a_valider");
  const awaiting = statuses.filter((x) => x.state !== "connected");
  const showEst = scope.selection === "all" && scope.establishments.length > 1;
  const q = scope.selection === "all" ? "" : `&e=${scope.selection}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Croissance" title="Réseaux sociaux"
        description="Calendrier des publications Instagram et Facebook, à partir des visuels du Studio. ALTAIR peut préparer tout seul le menu du jour, les événements, les fermetures exceptionnelles et les beaux avis, puis les publier à l'heure choisie."
        actions={manage ? <Link href="/reseaux-sociaux/nouveau" className="inline-flex h-11 items-center gap-1.5 rounded-[10px] bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"><Plus className="h-4 w-4" aria-hidden />Programmer</Link> : undefined} />
      {sp.ok === "1" && <div className="mb-4"><Alert tone="success" title="Publication programmée." /></div>}
      {awaiting.length > 0 && (
        <div className="mb-4" data-meta-awaiting>
          <Alert tone="warning" title="En attente d'accès Meta : rien n'est publié pour l'instant.">
            L&apos;application Meta (Instagram et Facebook) n&apos;est pas encore créée et validée. Le calendrier, la validation et la préparation automatique fonctionnent déjà :
            les publications planifiées partiront à leur heure dès que la page Facebook sera reliée dans <Link href="/reseaux-sociaux/reglages" className="underline">Automatique et connexion</Link>.
          </Alert>
        </div>
      )}
      {manage && <ImageRenderer items={pending} />}
      {toApprove.length > 0 && (
        <Card className="mb-4" data-to-approve>
          <CardTitle hint="Préparées automatiquement : rien ne part sans votre accord (réglable).">À valider ({toApprove.length})</CardTitle>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">{toApprove.map((p) => (
            <div key={p.id}><p className="mb-1 text-xs text-muted">{frLongDay(p.day, today)}</p><PostCard p={p} manage={manage} showEst={showEst} /></div>
          ))}</div>
        </Card>
      )}
      <div className="mb-3 flex items-center gap-2">
        <Link href={`/reseaux-sociaux?w=${addDaysIso(w, -7)}${q}`} className={small} aria-label="Semaine précédente"><ChevronLeft className="h-4 w-4" aria-hidden /></Link>
        <p className="text-sm font-semibold text-fg">Semaine du {frLongDay(w, today)}</p>
        <Link href={`/reseaux-sociaux?w=${addDaysIso(w, 7)}${q}`} className={small} aria-label="Semaine suivante"><ChevronRight className="h-4 w-4" aria-hidden /></Link>
        {w !== monday(today) && <Link href={`/reseaux-sociaux?w=${today}${q}`} className={small}>Cette semaine</Link>}
      </div>
      {posts.length === 0 && upcoming.length === 0 ? (
        <EmptyState title="Aucune publication programmée"
          action={manage ? <Link href="/reseaux-sociaux/reglages" className="text-sm text-accent hover:underline">Activer la préparation automatique</Link> : undefined}>
          Programmez un visuel du Studio, ou laissez ALTAIR préparer le menu du jour, les événements et les beaux avis.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-7" data-calendar>
          {days.map((d) => {
            const list = posts.filter((p) => p.day === d);
            return (
              <section key={d} className={`rounded-2xl border bg-surface-2/60 p-2 ${d === today ? "border-accent" : "border-border"}`} aria-label={frLongDay(d, today)}>
                <h2 className="mb-2 text-xs font-semibold capitalize text-muted">{frLongDay(d, today)}</h2>
                {list.length ? <div className="space-y-2">{list.map((p) => <PostCard key={p.id} p={p} manage={manage} showEst={showEst} />)}</div> : <p className="text-xs text-muted">—</p>}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
