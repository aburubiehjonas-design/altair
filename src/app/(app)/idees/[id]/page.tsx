import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { FeedbackError, getFeedback } from "@/lib/services/core/feedback";
import { statusDef } from "@/lib/feedback/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Label } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { frDateTime } from "@/lib/format/date-heure";
import { commentAction, withdrawAction } from "../actions";
import { textareaClass } from "@/components/feedback/textarea";
import { Sky, StarPath } from "../sky";
import { KindBadge, StatusBadge, Thread } from "@/components/feedback/thread";

export const metadata: Metadata = { title: "Votre demande" };

/** Une demande à ALTAIR : son avancement, les échanges et un message à envoyer. */
export default async function IdeaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const f = await getFeedback(s.ctx, (await params).id).catch((e) => {
    if (e instanceof FeedbackError) notFound();
    throw e;
  });
  const it = f.item;
  const thanks = (await searchParams).merci === "1";
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link href="/idees" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Toutes mes demandes
      </Link>
      <Sky arrive={thanks}>
        {thanks && (
          <p role="status" className="mb-3 text-body font-semibold text-fg" data-thanks>
            Merci, ALTAIR a bien reçu votre demande.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <KindBadge kind={it.kind} />
          {it.status === "pas_maintenant" && <StatusBadge status={it.status} />}
          <span>
            {f.authorName}, le {frDateTime(it.createdAt)}
            {f.establishment ? ` · ${f.establishment}` : ""}
          </span>
        </div>
        <h1 className="mt-2 max-w-2xl break-words text-h3 font-semibold leading-snug text-fg sm:text-h2">{it.title}</h1>
        <p className="mb-7 mt-2 max-w-xl text-sm text-muted" data-status-promise>
          {statusDef(it.status).promise}
          {f.mine && it.status === "recue" && !it.firstResponseAt && " Vous serez prévenu ici dès qu'elle répond."}
        </p>
        <StarPath status={it.status} />
      </Sky>
      {(it.body || it.hasScreenshot) && (
        <Card>
          {it.body && <p className="whitespace-pre-line break-words text-sm leading-relaxed text-fg">{it.body}</p>}
          {it.hasScreenshot && (
            <a href={`/idees/capture/${it.id}`} target="_blank" rel="noopener" className="mt-3 inline-block">
              <Img
                src={`/idees/capture/${it.id}`}
                alt="Image jointe, ouvrir en grand"
                className="max-h-80 rounded-tile border border-border"
              />
            </a>
          )}
        </Card>
      )}
      <Card>
        <CardTitle>Échanges</CardTitle>
        <Thread
          messages={f.thread}
          empty="Pas encore de réponse. Vous pouvez ajouter une précision : un exemple concret aide beaucoup."
        />
        <ActionForm action={commentAction} submit="Envoyer" pending="Envoi…" hidden={{ id: it.id }} className="mt-5">
          <Label htmlFor="fb-c">Ajouter un message</Label>
          <textarea id="fb-c" name="body" required minLength={2} maxLength={2000} rows={3} className={textareaClass} />
        </ActionForm>
      </Card>
      {f.canWithdraw && (
        <ActionForm
          action={withdrawAction}
          submit="Retirer ma demande"
          pending="Retrait…"
          hidden={{ id: it.id }}
          confirm="Retirer cette demande ? Elle sera effacée, avec son image et ses messages."
          buttonClass="min-h-11 px-1 text-sm text-muted underline-offset-2 hover:text-danger hover:underline disabled:opacity-50"
        />
      )}
    </div>
  );
}
