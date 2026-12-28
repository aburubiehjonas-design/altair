import { apercu } from "@/lib/format/apercu";
import type { Metadata } from "next";
import { versionActualite } from "@/lib/marketing/version-vue";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { Plus, Settings } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { db } from "@/lib/db/pool";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { CLOSED_THAT_DAY } from "@/lib/services/marketing/social-insights";
import { announcesClosure } from "@/lib/social/deja-dit";
import { alerteDatePassee } from "@/lib/social/date-passee";
import { requestNow } from "@/lib/request-now";
import { addDaysIso, frLongDay } from "@/lib/social/rules";
import {
  EDITABLE,
  LATE_NEWS_CONFIRM,
  TOPIC_LABELS,
  sourceLabel,
  postStatus,
  type GooglePostStatus,
} from "@/lib/google-posts/rules";
import { NOTHING_HELP, nothingToTell } from "@/lib/services/marketing/google-posts-commun";
import {
  accessState,
  googlePostNothingToTell,
  groupBlocked,
  publishReadiness,
} from "@/lib/services/marketing/google-posts-reglages";
import {
  OUTSIDE_MAX,
  QUEUE_MAX,
  googlePostQueue,
  googlePostsOutside,
  isStoppedGooglePost,
  listGooglePosts,
} from "@/lib/services/marketing/google-posts";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { approveGooglePostAction, cancelGooglePostAction } from "../actualites-actions";

export const metadata: Metadata = { title: "Actualités Google" };
export const dynamic = "force-dynamic";
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-8 lg:text-xs";

type Post = Awaited<ReturnType<typeof listGooglePosts>>[number];

function PostCard({
  p,
  manage,
  showEst,
  today,
  shut,
  inDay = false,
}: {
  p: Post;
  manage: boolean;
  showEst: boolean;
  today: string;
  /** Jours de fermeture à venir (« établissement|jour »). */
  shut: ReadonlySet<string>;
  /** Dans le calendrier : le jour est déjà le titre de la case. */
  inDay?: boolean;
}) {
  const st = postStatus(p);
  const editable = EDITABLE.includes(p.status as GooglePostStatus);
  // Retenue à son heure, une actualité à valider reste un jour de plus : validée, elle part aussitôt (C04-375).
  const late = p.status === "brouillon" && p.scheduledFor < requestNow();
  const past = editable ? alerteDatePassee(p.summary, p.day, today) : null;
  // Congé noté après la préparation : dit ici aussi, pas seulement une fois l'actualité ouverte (C04-370).
  const closed =
    editable && p.source !== "horaires" && shut.has(`${p.establishmentId}|${p.day}`) && !announcesClosure(p.summary);
  return (
    <div
      className="rounded-xl border border-border bg-surface p-3 shadow-xs"
      data-gpost={p.id}
      data-gpost-status={p.status}
    >
      <Link href={`/reputation/actualites/${p.id}`} className="block hover:text-accent">
        <span className="block text-xs font-semibold">
          {inDay ? p.time : `${frLongDay(p.day, today)} · ${p.time}`}
          {showEst ? ` · ${p.establishmentName}` : ""}
        </span>
        <span className="mt-0.5 line-clamp-3 text-sm leading-snug">{p.summary}</span>
        <span className="block text-xs text-muted">
          {TOPIC_LABELS[p.topicType as "STANDARD"] ?? p.topicType} · {sourceLabel(p.source)}
        </span>
      </Link>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.generator === "ia" && (
          <Badge tone="accent" title={p.rationale ?? undefined}>
            Proposée par l&apos;IA
          </Badge>
        )}
        {p.generator === "modele" && (
          <Badge tone="neutral" title={p.rationale ?? undefined}>
            Modèle ALTAIR
          </Badge>
        )}
        {p.status === "planifie" && p.lastError && (
          <Badge tone="neutral" title={p.lastError}>
            en attente d&apos;accès
          </Badge>
        )}
      </div>
      {/* Retenue avant l'envoi, mot interdit, alcool : dit à côté de « Valider », pas seulement une fois ouverte (C04-374). */}
      {p.status === "brouillon" && p.lastError && (
        <p className="mt-1 text-xs font-medium text-warning" data-gpost-reason>
          {p.lastError}
        </p>
      )}
      {late && (
        <p className="mt-1 text-xs font-medium text-warning" data-gpost-late>
          Heure passée : validée, elle part dans les 15 minutes, entre 8 h et 22 h.
        </p>
      )}
      {closed && !(p.status === "brouillon" && p.lastError) && (
        <p className="mt-1 text-xs font-medium text-warning" data-gpost-shut>
          {CLOSED_THAT_DAY}
        </p>
      )}
      {past && (
        <p className="mt-1 text-xs font-medium text-warning" data-gpost-past>
          {past}
        </p>
      )}
      {p.rationale && p.status === "brouillon" && (
        <p className="mt-1 line-clamp-3 text-xs text-muted">Pourquoi : {p.rationale}</p>
      )}
      {manage && p.status === "brouillon" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <ActionForm
            action={approveGooglePostAction}
            hidden={{ id: p.id, vue: versionActualite(p) }}
            submit="Valider"
            pending="…"
            confirm={late ? LATE_NEWS_CONFIRM : undefined}
            buttonClass={small}
            className="space-y-0"
          />
          <ActionForm
            action={cancelGooglePostAction}
            hidden={{ id: p.id }}
            submit="Écarter"
            pending="…"
            confirm="Écarter cette actualité ? Elle ne sera pas publiée sur Google."
            buttonClass={`${small} text-danger`}
            className="space-y-0"
          />
        </div>
      )}
    </div>
  );
}

/** Une ligne par actualité : date, début du texte. */
function PostLines({
  posts,
  showEst,
  today,
  withStatus = false,
}: {
  posts: Post[];
  showEst: boolean;
  today: string;
  withStatus?: boolean;
}) {
  return (
    <ul className="space-y-1 text-sm">
      {posts.map((p) => (
        <li key={p.id} data-gpost-line={p.id}>
          <Link
            href={`/reputation/actualites/${p.id}`}
            className="flex min-h-11 flex-wrap items-center hover:text-accent lg:min-h-0"
          >
            <span className="min-w-0 break-words">
              {frLongDay(p.day, today)} · {showEst ? `${p.establishmentName} · ` : ""}
              {apercu(p.summary, 90)}
              {/* Dans « Publiées », seule celle retirée directement chez Google porte un état (C04-384). */}
              {(withStatus || (p.status === "publie" && p.googleState === "DELETED")) && (
                <>
                  {" "}
                  <Badge tone={postStatus(p).tone}>{postStatus(p).label}</Badge>
                </>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Nombre d'une liste ; à sa limite de lecture, il dit que d'autres existent (« les 100 dernières »). */
const many = (n: number, which: string, max = QUEUE_MAX) => (n < max ? n : `les ${max} ${which}`);

/** « dim. 27 » : les jours libres tiennent sur une ligne ou deux. */
const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", timeZone: "UTC" });

export default async function GooglePostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "reviews.manage");
  const today = todayParis();
  // Restaurant choisi gardé d'une page à l'autre.
  const q = scope.selection === "all" ? "" : `?e=${scope.selection}`;
  const days = Array.from({ length: 14 }, (_, i) => addDaysIso(today, i));
  const [posts, queue, outside, states] = await Promise.all([
    listGooglePosts(s.ctx, scope.establishmentIds, today, days[13]!),
    googlePostQueue(s.ctx, scope.establishmentIds),
    googlePostsOutside(s.ctx, scope.establishmentIds, addDaysIso(today, -30), days[13]!),
    Promise.all(
      scope.establishmentIds.map(async (id) => ({
        id,
        name: scope.establishments.find((e) => e.id === id)?.name ?? "",
        r: publishReadiness(await accessState(s.ctx.organizationId, id)),
      })),
    ),
  ]);
  // Jusqu'à la dernière actualité affichée : une actualité à valider peut être prévue au-delà des 14 jours.
  const lastDay = queue.reduce((max, p) => (p.day > max ? p.day : max), days[13]!);
  const closures = await Promise.all(
    scope.establishmentIds.map(async (id) =>
      (await closedDays(s.ctx.organizationId, id, today, lastDay, db)).map((d) => `${id}|${d}`),
    ),
  );
  const shut = new Set(closures.flat());
  const showEst = scope.establishmentIds.length > 1;
  const blocking = groupBlocked(states);
  const published = (
    await listGooglePosts(s.ctx, scope.establishmentIds, addDaysIso(today, -30), addDaysIso(today, -1))
  )
    .filter((p) => p.status === "publie")
    .reverse();
  const toApprove = queue.filter((p) => p.status === "brouillon");
  const problems = queue.filter(isStoppedGooglePost);
  // Échec passager : ALTAIR réessaie seul, rien à corriger.
  const retrying = queue.filter((p) => p.status === "echec" && p.nextAttemptAt);
  const waiting = queue.filter((p) => p.status === "planifie");
  // Rien de prévu alors que le rythme est choisi : l'écran redemandait de le choisir, sans dire que les sources n'ont rien donné.
  const rhythm =
    posts.length === 0 && scope.establishmentIds.length === 1
      ? await googlePostNothingToTell(s.ctx, scope.establishmentIds[0]!)
      : null;
  const freeDays = days.filter((d) => !posts.some((p) => p.day === d));
  return (
    <>
      <FreshMarketing />
      <PageHeader
        eyebrow="Marketing · Google"
        title="Actualités Google"
        description="Préparées avec vos vraies données. Vous validez, ou elles partent seules."
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/reputation/actualites/nouvelle${q}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Écrire une actualité
              </Link>
              <Link
                href={`/reputation/actualites/reglages${q}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border px-4 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-10"
              >
                <Settings className="h-4 w-4" aria-hidden />
                Rythme et publication
              </Link>
            </div>
          ) : undefined
        }
      />
      <div className="mb-4 space-y-2" data-gpost-access>
        {blocking.length === 0 ? (
          <Alert tone="success" title={states[0]?.r.text ?? "Google relié."} />
        ) : (
          blocking.map(({ first, who }) => (
            <Alert
              key={first.id}
              tone={first.r.code === "demo" ? "demo" : "warning"}
              title={`${who ? `${who} : ` : ""}${first.r.text}`}
            >
              {first.r.href && (
                <Link href={first.r.href} className="underline">
                  {first.r.code === "stop" ? "Automatisations" : "Réglages › Connexions"}
                </Link>
              )}
            </Alert>
          ))
        )}
      </div>
      {toApprove.length > 0 && (
        <Card className="mb-4" data-gpost-to-approve>
          <CardTitle hint="Préparées par ALTAIR : rien ne part sans votre accord (sauf publication automatique activée).">
            À valider ({many(toApprove.length, "prochaines")})
          </CardTitle>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {toApprove.map((p) => (
              <PostCard key={p.id} p={p} manage={manage} showEst={showEst} today={today} shut={shut} />
            ))}
          </div>
        </Card>
      )}
      {problems.length > 0 && (
        <Card id="en-echec" className="mb-4 scroll-mt-20" data-gpost-problems>
          <CardTitle hint="Rien n'est publié tant qu'elles ne sont pas corrigées ou relancées.">
            En échec ou bloquées ({many(problems.length, "dernières")})
          </CardTitle>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {problems.map((p) => (
              <PostCard key={p.id} p={p} manage={manage} showEst={showEst} today={today} shut={shut} />
            ))}
          </div>
        </Card>
      )}
      {waiting.length > 0 && (
        <Card id="en-attente" className="mb-4 scroll-mt-20" data-gpost-waiting>
          <CardTitle hint="Leur heure est passée : sans départ dans les 24 h, elles sont abandonnées.">
            En attente d&apos;envoi ({many(waiting.length, "prochaines")})
          </CardTitle>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {waiting.map((p) => (
              <PostCard key={p.id} p={p} manage={manage} showEst={showEst} today={today} shut={shut} />
            ))}
          </div>
        </Card>
      )}
      {retrying.length > 0 && (
        <Card className="mb-4" data-gpost-retrying>
          <CardTitle hint="Google n'a pas pu les prendre : ALTAIR réessaie tout seul.">
            Nouvel essai prévu ({retrying.length})
          </CardTitle>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {retrying.map((p) => (
              <PostCard key={p.id} p={p} manage={manage} showEst={showEst} today={today} shut={shut} />
            ))}
          </div>
        </Card>
      )}
      <h2 className="mb-3 text-lead font-bold tracking-[-0.02em] text-fg">Les 14 prochains jours</h2>
      {posts.length === 0 ? (
        <EmptyState
          title="Aucune actualité prévue"
          action={
            manage ? (
              <Link href={`/reputation/actualites/reglages${q}`} className="text-sm text-accent hover:underline">
                {rhythm?.enabled ? "Voir le rythme et les sources" : "Choisir le rythme des actualités"}
              </Link>
            ) : undefined
          }
        >
          {rhythm?.day ? (
            `${nothingToTell(rhythm.day, today)} ${NOTHING_HELP}`
          ) : rhythm?.enabled ? (
            "Le rythme est choisi : ALTAIR prépare chaque actualité vers 6 h du matin, quelques jours avant sa sortie."
          ) : manage ? (
            <>
              Choisissez les jours (ou le nombre par semaine) : ALTAIR prépare chaque actualité quelques heures avant,
              avec l&apos;IA si elle est activée, sinon avec ses modèles.
            </>
          ) : (
            "Les prochaines s'affichent ici dès qu'une personne qui gère les avis en prépare."
          )}
        </EmptyState>
      ) : (
        <>
          <div
            className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
            data-gpost-calendar
          >
            {days
              .filter((d) => posts.some((p) => p.day === d))
              .map((d) => (
                <section
                  key={d}
                  className={`min-w-0 rounded-2xl border bg-surface-2/60 p-3 ${d === today ? "border-accent" : "border-border"}`}
                  aria-label={frLongDay(d, today)}
                >
                  <h3 className="mb-2 text-xs font-semibold text-muted first-letter:uppercase">
                    {frLongDay(d, today)}
                  </h3>
                  <div className="space-y-2">
                    {posts
                      .filter((p) => p.day === d)
                      .map((p) => (
                        <PostCard key={p.id} p={p} manage={manage} showEst={showEst} today={today} shut={shut} inDay />
                      ))}
                  </div>
                </section>
              ))}
          </div>
          {freeDays.length > 0 && (
            <p className="mt-3 text-sm text-muted" data-gpost-free-days>
              Rien de prévu : {freeDays.map(shortDay).join(", ")}.
            </p>
          )}
        </>
      )}
      {outside.later.length > 0 && (
        <Card className="mt-6" data-gpost-later>
          <CardTitle>Prévues plus tard ({many(outside.later.length, "prochaines", OUTSIDE_MAX)})</CardTitle>
          <PostLines posts={outside.later} showEst={showEst} today={today} />
        </Card>
      )}
      {outside.dropped.length > 0 && (
        <Card id="non-publiees" className="mt-6 scroll-mt-20" data-gpost-dropped>
          <CardTitle hint={manage ? "Ouvrez-en une pour reprendre son texte." : undefined}>
            Non publiées ou retirées ces 30 derniers jours ({many(outside.dropped.length, "dernières", OUTSIDE_MAX)})
          </CardTitle>
          <PostLines posts={outside.dropped} showEst={showEst} today={today} withStatus />
        </Card>
      )}
      {(published.length > 0 || outside.older.length > 0) && (
        <Card className="mt-6" data-gpost-published>
          <CardTitle>Publiées ces 30 derniers jours ({published.length})</CardTitle>
          <PostLines posts={published} showEst={showEst} today={today} />
          {outside.older.length > 0 && (
            <details data-gpost-older>
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                {outside.older.length === OUTSIDE_MAX
                  ? `Plus anciennes (les ${OUTSIDE_MAX} dernières)`
                  : `Plus anciennes (${outside.older.length})`}
              </summary>
              <PostLines posts={outside.older} showEst={showEst} today={today} />
            </details>
          )}
        </Card>
      )}
    </>
  );
}
