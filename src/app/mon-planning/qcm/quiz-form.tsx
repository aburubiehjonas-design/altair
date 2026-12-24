"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useStored, writeStored } from "@/lib/react/use-stored";
import { submitQuizAction } from "./actions";
import { QUIZ_DRAFT, readQuizDraft, type QuizDraft } from "./quiz-draft";

/**
 * Une question à la fois, quatre réponses au pouce ; on peut revenir en arrière tant que le QCM n'est pas rendu. Les
 * réponses restent sur le téléphone jusqu'à l'envoi : le QCM se fait en plein service, une interruption effaçait tout.
 */
export function QuizForm({ quizId, questions }: { quizId: string; questions: { text: string; answers: string[] }[] }) {
  const stored = useStored(QUIZ_DRAFT);
  const kept = useMemo(() => readQuizDraft(stored, quizId, questions), [stored, quizId, questions]);
  // Stockage refusé par le téléphone : les réponses vivent au moins le temps de la page.
  const [local, setLocal] = useState<QuizDraft | null>(null);
  const { at, picks } = local ?? kept;
  const save = (next: QuizDraft) => {
    setLocal(next);
    writeStored(QUIZ_DRAFT, JSON.stringify({ quizId, order: questions.map((x) => x.text), ...next }));
  };
  const [error, setError] = useState<string | null>(null);
  const [sending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const q = questions[at]!;
  const last = at === questions.length - 1;
  const go = (n: number) => {
    save({ at: n, picks });
    requestAnimationFrame(() => heading.current?.focus());
  };
  const send = () =>
    start(async () => {
      setError(null);
      try {
        const r = await submitQuizAction(
          quizId,
          picks.map((p) => p ?? -1),
        );
        if (r.status === "error") setError(r.message);
        else {
          writeStored(QUIZ_DRAFT, null);
          window.scrollTo({ top: 0 });
        }
      } catch {
        setError("Pas de réseau : vos réponses sont gardées à l'écran, réessayez.");
      }
    });
  return (
    <div data-quiz={at + 1}>
      <p className="num text-sm font-semibold text-muted">
        Question {at + 1} sur {questions.length}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.round((100 * (at + 1)) / questions.length)}%` }}
        />
      </div>
      <h2 ref={heading} tabIndex={-1} id="question" className="mt-4 text-lg font-semibold leading-snug outline-none">
        {q.text}
      </h2>
      <div role="radiogroup" aria-labelledby="question" className="mt-4 space-y-2">
        {q.answers.map((a, i) => (
          <label
            key={`${at}-${i}`}
            className={cn(
              "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-surface px-4 py-3 text-body",
              picks[at] === i ? "border-accent bg-accent-soft font-semibold" : "border-border-strong",
            )}
          >
            <input
              type="radio"
              name={`q${at}`}
              checked={picks[at] === i}
              onChange={() => save({ at, picks: picks.map((x, j) => (j === at ? i : x)) })}
              className="h-5 w-5 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 break-words">{a}</span>
          </label>
        ))}
      </div>
      <div className="mt-5 flex gap-2">
        {at > 0 && (
          <button type="button" onClick={() => go(at - 1)} className={buttonClass("secondary", "md") + " h-12"}>
            Retour
          </button>
        )}
        <button
          type="button"
          disabled={picks[at] === null || sending}
          onClick={() => (last ? send() : go(at + 1))}
          className={buttonClass("primary", "md") + " h-12 flex-1"}
        >
          {last ? (sending ? "Envoi…" : "Rendre mes réponses") : "Suivante"}
        </button>
      </div>
      <div aria-live="polite" className="mt-3">
        {error && <Alert tone="danger" title={error} />}
      </div>
    </div>
  );
}
