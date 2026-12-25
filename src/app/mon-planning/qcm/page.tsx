import Link from "next/link";
import { CircleCheck, CircleX } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { fmtMark, quizDayLabel } from "@/lib/administratif/sales-steps";
import { myQuiz } from "@/lib/services/administratif/administratif-qcm";
import { EmptyState, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { QuizForm } from "./quiz-form";
import { BackLink } from "@/components/team/my-space/back-link";

export const metadata = { title: "QCM" };

/** Mon espace › QCM des étapes de vente (v0.804) : répondre pendant le service, puis la note et la correction. */
export default async function MyQuizPage() {
  const s = await requirePage("self.view");
  const q = await myQuiz(s.ctx);
  // Audit applis 23/12 (tour 5) : sans QCM, la page n'avait aucun titre (seulement la carte vide).
  if (!q)
    return (
      <div className="max-w-xl">
        <BackLink href="/mon-planning">Mon planning</BackLink>
        <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">QCM des étapes de vente</h1>
        <EmptyState title="Pas de QCM pour le moment">
          Quand votre responsable en prépare un, il s&apos;ouvre ici. Vous n&apos;avez rien à faire.
        </EmptyState>
      </div>
    );
  const history = q.history.filter((h) => h.day !== q.day);
  return (
    <div className="max-w-xl">
      <BackLink href="/mon-planning">Mon planning</BackLink>
      <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg">QCM des étapes de vente</h1>
      <p className="mb-4 text-sm text-muted">
        {q.size} questions, QCM du {quizDayLabel(q.day)}
      </p>
      {q.state === "sans_note" && (
        <EmptyState title="Vous n'avez rien à faire pour l'instant">
          Votre responsable doit d&apos;abord vous envoyer une note qui explique le QCM. Elle arrivera dans vos
          documents.
        </EmptyState>
      )}
      {q.state === "note" && (
        <EmptyState
          title="Une note à signer d'abord"
          action={
            <Link href="/mon-planning/documents" className={buttonClass("primary", "md") + " h-12"}>
              Ouvrir mes documents
            </Link>
          }
        >
          Elle explique à quoi sert le QCM et qui voit votre note. Une fois signée, le QCM s&apos;ouvre.
        </EmptyState>
      )}
      {q.state === "attente" && (
        <EmptyState title="Le QCM s'ouvre pendant votre service">
          Pointez votre arrivée, puis revenez ici. Il ne se fait jamais sur votre temps libre.
        </EmptyState>
      )}
      {q.state === "ouvert" && <QuizForm key={q.quizId} quizId={q.quizId} questions={q.questions} />}
      {q.state === "fait" && (
        <>
          <section className="rounded-2xl border border-border bg-surface p-5 text-center" data-my-mark>
            <p className="text-sm text-muted">Votre note</p>
            <p className="num text-4xl font-bold tracking-[-0.03em]">{fmtMark(q.mark)} / 20</p>
            <p className="mt-1 text-sm text-muted">
              {pluriel(q.correct, "bonne réponse", "bonnes réponses")} sur {q.size}. Vous et la direction êtes les seuls
              à la voir.
            </p>
          </section>
          <h2 className="mb-2 mt-5 font-semibold">La correction</h2>
          <ol className="divide-y divide-border rounded-2xl border border-border bg-surface px-4">
            {q.review.map((r) => (
              <li key={r.text} className="flex gap-3 py-3 text-sm">
                {r.ok ? (
                  <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-label="Juste" />
                ) : (
                  <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-label="Faux" />
                )}
                <div className="min-w-0 break-words">
                  <p className="font-semibold">{r.text}</p>
                  {!r.ok && <p className="text-muted">Votre réponse : {r.given}</p>}
                  <p>{r.ok ? r.good : <>Bonne réponse : {r.good}</>}</p>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      {history.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-2 font-semibold">Mes notes d&apos;avant</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface px-4 text-sm">
            {history.map((h) => (
              <li key={h.day} className="flex justify-between py-2.5">
                {quizDayLabel(h.day)}
                <span className="num font-semibold">{fmtMark(h.mark)} / 20</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
