import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { FeedbackError } from "@/lib/services/feedback";
import { getTopic } from "@/lib/services/forum";
import { forumCategoryDef, moduleLabel, statusDef } from "@/lib/feedback/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { frDateTime, frDay } from "../../ui";
import { ReplyForm } from "../forms";
import { hideReplyAction, moderateAction, solutionAction, toIdeaAction } from "../actions";

export const metadata: Metadata = { title: "Sujet d'entraide" };
const small = "inline-flex h-8 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none";
const Amb = () => <Badge tone="info">Ambassadeur</Badge>;

export default async function TopicPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("feedback.use");
  let d: Awaited<ReturnType<typeof getTopic>>;
  try { d = await getTopic(s.ctx, (await params).id); } catch (e) { if (e instanceof FeedbackError) notFound(); throw e; }
  const t = d.topic;
  return (
    <>
      <PageHeader eyebrow={`Entraide · n°${t.number}`} title={t.title} actions={<Link href="/idees/entraide" className="text-sm text-accent hover:underline">Tous les sujets</Link>} />
      {t.hidden && <div className="mb-4"><Alert tone="warning" title="Sujet masqué">Il n&apos;est visible que par la direction et son auteur.</Alert></div>}
      {d.idea && <div className="mb-4"><Alert tone="info" title={`Devenu l'idée n°${d.idea.number} (${statusDef(d.idea.status).label})`}><Link href={`/idees/${d.idea.id}`} className="text-accent underline">{d.idea.title}</Link> : votez pour la soutenir.</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <Badge tone={t.category === "astuce" ? "success" : t.category === "question" ? "info" : "neutral"}>{forumCategoryDef(t.category).label}</Badge>
              {t.module && <span>{moduleLabel(t.module)}</span>}<span>·</span><span className="font-medium text-fg">{d.authorName}</span>{d.authorAmbassador && <Amb />}<span>le {frDay(t.createdAt)}</span>
            </div>
            <p className="mt-3 whitespace-pre-line text-sm text-fg/90">{t.body}</p>
          </Card>
          <Card>
            <CardTitle>{d.replies.length ? `${d.replies.length} réponse${d.replies.length > 1 ? "s" : ""}` : "Réponses"}</CardTitle>
            {!d.replies.length ? <p className="text-sm text-muted">Pas encore de réponse. Si vous connaissez la solution, partagez-la !</p> : (
              <ol className="space-y-3">
                {d.replies.map((r) => (
                  <li key={r.id} className={`rounded-xl border px-4 py-3 text-sm ${r.solution ? "border-success/25 bg-success/8" : "border-border bg-surface-2/60"} ${r.hidden ? "opacity-60" : ""}`}>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span className="font-medium text-fg">{r.authorName}</span>{r.ambassador && <Amb />}<span>· {frDateTime(r.createdAt)}</span>
                      {r.solution && <Badge tone="success"><CheckCircle2 className="mr-0.5 inline h-3 w-3" aria-hidden />Solution</Badge>}
                      {r.hidden && <Badge tone="warning">Masquée</Badge>}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-fg/90">{r.body}</p>
                    {(d.can.solve || d.can.moderate) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {d.can.solve && !r.hidden && (
                          <ActionForm action={solutionAction} hidden={{ id: t.id, replyId: r.solution ? "" : r.id }} submit={r.solution ? "Retirer la solution" : "C'est la solution"} buttonClass={small} className="space-y-1" />
                        )}
                        {d.can.moderate && (
                          <ActionForm action={hideReplyAction} hidden={{ replyId: r.id, value: r.hidden ? "0" : "1" }} submit={r.hidden ? "Rétablir" : "Masquer"} buttonClass={small} className="space-y-1"
                            confirm={r.hidden ? undefined : "Masquer cette réponse pour l'équipe ? Elle reste visible par la modération."} />
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
            <div className="mt-4">
              {d.can.reply ? <ReplyForm id={t.id} /> : <p className="text-sm text-muted">Ce sujet est fermé aux nouvelles réponses.</p>}
            </div>
          </Card>
        </div>
        <div className="space-y-4">
          {d.can.toIdea && (
            <Card>
              <CardTitle hint="La direction la verra dans sa file « À trier », l'équipe pourra voter.">Faire de ce sujet une idée</CardTitle>
              <ActionForm action={toIdeaAction} hidden={{ id: t.id }} submit="Transformer en idée" pending="Création…" />
            </Card>
          )}
          {d.can.moderate && (
            <Card>
              <CardTitle hint="Direction et ambassadeurs">Animer</CardTitle>
              <div className="flex flex-wrap gap-2">
                <ActionForm action={moderateAction} hidden={{ id: t.id, field: "pinned", value: t.pinned ? "0" : "1" }} submit={t.pinned ? "Désépingler" : "Épingler en haut"} buttonClass={small} className="space-y-1" />
                <ActionForm action={moderateAction} hidden={{ id: t.id, field: "locked", value: t.locked ? "0" : "1" }} submit={t.locked ? "Rouvrir" : "Fermer aux réponses"} buttonClass={small} className="space-y-1" />
                {d.can.manage && <ActionForm action={moderateAction} hidden={{ id: t.id, field: "hidden", value: t.hidden ? "0" : "1" }} submit={t.hidden ? "Rendre visible" : "Masquer le sujet"} buttonClass={small} className="space-y-1"
                  confirm={t.hidden ? undefined : "Masquer ce sujet pour l'équipe ?"} />}
              </div>
            </Card>
          )}
          <Card>
            <CardTitle>Bon à savoir</CardTitle>
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
              <li>Visible par votre équipe uniquement.</li>
              <li>{t.category === "question" ? "L'auteur marque la réponse qui l'a aidé : elle rapporte des points à son auteur." : "Une astuce utile ? Répondez pour remercier ou compléter."}</li>
              <li>Un problème dans ALTAIR ? <Link href="/idees/nouvelle?type=probleme" className="text-accent hover:underline">Signalez-le</Link> pour qu&apos;il soit corrigé.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
