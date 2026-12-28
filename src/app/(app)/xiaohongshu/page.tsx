import { versionXhs } from "@/lib/marketing/version-vue";
import type { Metadata } from "next";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { requestNow } from "@/lib/request-now";
import { alerteDatePassee } from "@/lib/social/date-passee";
import { addDaysIso, frLongDay, parisDay, parisTime, semaineEnMots } from "@/lib/social/rules";
import { getXhsProfile } from "@/lib/services/marketing/xiaohongshu";
import { listXhsCancelled, listXhsOlder, listXhsPosts } from "@/lib/services/marketing/xiaohongshu-publications";
import { xhsWarnings } from "@/lib/services/marketing/xiaohongshu-auto";
import { STATUSES, weekdayOf, type XhsStatus } from "@/lib/xiaohongshu/rules";
import { XhsNotLinked, XhsThumb, xhsScope, xhsWhen, type SP } from "@/components/xiaohongshu/shared";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { approveXhsAction, cancelXhsAction, reopenXhsAction, restoreXhsAction } from "./actions";

export const metadata: Metadata = { title: "Xiaohongshu" };
export const dynamic = "force-dynamic";
/** « C'est publié » touché par erreur se rattrape pendant deux jours, sans charger les anciennes lignes d'un bouton. */
const REOPEN_MS = 48 * 3_600_000;
const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export default async function XiaohongshuPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.view");
  const { est, picker } = await xhsScope(s, await searchParams, "/xiaohongshu");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const now = requestNow(),
    today = parisDay(now);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const [profile, { waiting, published }, cancelled, older] = await Promise.all([
    getXhsProfile(s.ctx, est.id),
    listXhsPosts(s.ctx, est.id, now),
    manage ? listXhsCancelled(s.ctx, est.id, now) : Promise.resolve([]),
    listXhsOlder(s.ctx, est.id, now),
  ]);
  const toCheck = await xhsWarnings(s.ctx, est.id, waiting, now);
  const monday = addDaysIso(today, -weekdayOf(today));
  const week = DAYS.map((l, i) => ({ l, day: addDaysIso(monday, i) }));
  const dayOf = (p: { publishedAt: Date | null; scheduledAt: Date }) => parisDay(p.publishedAt ?? p.scheduledAt);
  const all = [...waiting, ...published];
  const next = waiting.find((p) => p.status !== "a_valider" && p.scheduledAt >= now);
  const month = published.filter((p) => dayOf(p).slice(0, 7) === today.slice(0, 7)).length;
  const monthName = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "Europe/Paris" }).format(now);
  const tiles = [
    {
      l: "Prochaine publication",
      v: next
        ? `${frLongDay(parisDay(next.scheduledAt)).split(" ").slice(0, 2).join(" ")}, ${parisTime(next.scheduledAt)}`
        : "Aucune",
    },
    { l: "À valider", v: String(waiting.filter((p) => p.status === "a_valider").length) },
    { l: `Publiées en ${monthName}`, v: String(month) },
  ];
  const small = `${buttonClass("secondary")} pointer-coarse:h-11`;
  return (
    <>
      <FreshMarketing />
      <PageHeader
        title="Xiaohongshu"
        description="Le réseau des voyageurs chinois. ALTAIR prépare tout en chinois, vous appuyez sur Publier."
        actions={
          <>
            {picker}
            {manage && (
              <Link href={`/xiaohongshu/preparer?e=${est.id}`} className={buttonClass()}>
                Préparer une publication
              </Link>
            )}
          </>
        }
      />
      <XhsNotLinked linked={profile.linked} name={est.name} manage={manage} />
      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {tiles.map((k) => (
          <div key={k.l} className="first:max-sm:col-span-2 rounded-card border border-border bg-surface px-4 py-3">
            <dt className="text-meta text-muted">{k.l}</dt>
            <dd className="mt-0.5 text-lead font-bold text-fg">{k.v}</dd>
          </div>
        ))}
      </dl>
      <Card>
        <CardTitle>Cette semaine, {semaineEnMots(monday)}</CardTitle>
        <ol className="grid grid-cols-7 gap-1.5" data-xhs-week>
          {week.map(({ l, day }) => {
            const n = all.filter((p) => dayOf(p) === day).length;
            return (
              <li
                key={day}
                aria-current={day === today ? "date" : undefined}
                className={`flex min-h-18 flex-col items-center text-nowrap rounded-lg border px-0.5 py-2 ${n ? "bg-accent-soft" : "bg-surface-2"} ${day === today ? "border-accent" : "border-transparent"}`}
              >
                <span className="text-xs font-semibold">{l}</span>
                <span className="text-lead font-bold">{Number(day.slice(8))}</span>
                {n > 0 && (
                  <span className="text-xs text-muted">
                    {n}
                    <span className="max-sm:sr-only"> publication{n > 1 ? "s" : ""}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {!all.length && (
          <p className="mt-4 text-sm text-muted">
            Rien de prévu pour {est.name}.
            {manage && " Touchez « Préparer une publication » : le texte chinois s'écrit tout seul."}
          </p>
        )}
        <ul className="mt-4 divide-y divide-border">
          {all.map((p) => {
            const st = STATUSES[p.status as XhsStatus];
            const late = p.status !== "publiee" && p.scheduledAt < now;
            const toPublish = p.status === "a_valider" || p.status === "prete";
            const editable = manage && toPublish;
            const past = toPublish ? alerteDatePassee(`${p.title}\n${p.body}`, parisDay(p.scheduledAt), today) : null;
            return (
              <li key={p.id} data-xhs-post={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <XhsThumb mediaId={p.mediaIds[0]} />
                <div className="min-w-44 flex-1">
                  <p lang="zh" className="font-semibold text-fg wrap-anywhere">
                    {p.title}
                  </p>
                  <p className="text-sm text-muted">{p.label}</p>
                  <p className="text-sm text-muted">
                    {xhsWhen(p.publishedAt ?? p.scheduledAt)}
                    {p.source !== "manuel" && ", préparée par ALTAIR"}
                    {late && p.status !== "programmee" && <strong className="text-warning"> · heure passée</strong>}
                  </p>
                  {toCheck.has(p.id) && (
                    <p className="text-sm font-medium text-warning" data-xhs-check>
                      {toCheck.get(p.id)}
                    </p>
                  )}
                  {past && (
                    <p className="text-sm font-medium text-warning" data-xhs-past>
                      {past}
                    </p>
                  )}
                </div>
                <Badge tone={st.tone}>{st.label}</Badge>
                {manage && p.status === "publiee" && !p.statsAt && +now - +p.publishedAt! < REOPEN_MS && (
                  <ActionForm
                    action={reopenXhsAction}
                    hidden={{ id: p.id }}
                    submit="Pas encore publiée"
                    pending="…"
                    confirm="Remettre cette publication à publier ? Rien ne change sur Xiaohongshu."
                    className="space-y-0 max-sm:w-full"
                    buttonClass={small}
                  />
                )}
                {manage && p.status !== "publiee" && (
                  <div className="flex flex-wrap items-start gap-2 max-sm:w-full">
                    {p.status === "a_valider" && !late && (
                      <ActionForm
                        action={approveXhsAction}
                        hidden={{ id: p.id, vue: versionXhs(p) }}
                        submit="Valider"
                        pending="…"
                        className="space-y-0"
                        buttonClass={buttonClass()}
                      />
                    )}
                    {(p.status === "prete" || (p.status === "programmee" && late)) && profile.linked && (
                      <Link href={`/xiaohongshu/publier/${p.id}`} className={buttonClass()}>
                        {p.status === "prete" ? "Publier" : "Confirmer"}
                      </Link>
                    )}
                    {editable && (
                      <Link href={`/xiaohongshu/preparer?e=${est.id}&p=${p.id}`} className={small}>
                        Modifier
                      </Link>
                    )}
                    <ActionForm
                      action={cancelXhsAction}
                      hidden={{ id: p.id }}
                      submit="Annuler"
                      pending="…"
                      confirm={
                        p.status === "programmee"
                          ? "Annuler dans ALTAIR ? Pensez à la retirer aussi sur le site de Xiaohongshu."
                          : "Annuler cette publication ?"
                      }
                      className="space-y-0"
                      buttonClass={small}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {older.length > 0 && (
          <details className="mt-2" data-xhs-older>
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
              Publiées il y a plus de trois mois ({older.length === 100 ? "les 100 dernières" : older.length})
            </summary>
            <ul className="divide-y divide-border">
              {older.map((p) => (
                <li key={p.id} className="py-3">
                  <p lang="zh" className="font-semibold text-fg wrap-anywhere">
                    {p.title}
                  </p>
                  <p className="text-sm text-muted">
                    {p.label} · {frLongDay(dayOf(p), today)}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      {cancelled.length > 0 && (
        <Card className="mt-4" data-xhs-cancelled>
          <CardTitle>Annulées depuis moins de deux jours</CardTitle>
          <ul className="divide-y divide-border">
            {cancelled.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <XhsThumb mediaId={p.mediaIds[0]} />
                <div className="min-w-44 flex-1">
                  <p lang="zh" className="font-semibold text-fg wrap-anywhere">
                    {p.title}
                  </p>
                  <p className="text-sm text-muted">{p.label}</p>
                  <p className="text-sm text-muted">Prévue {lowerFirst(xhsWhen(p.scheduledAt))}</p>
                </div>
                <ActionForm
                  action={restoreXhsAction}
                  hidden={{ id: p.id }}
                  submit="Remettre"
                  pending="…"
                  className="space-y-0 max-sm:w-full"
                  buttonClass={small}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
