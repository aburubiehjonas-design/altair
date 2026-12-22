"use client";
import { useRef, useState, useTransition } from "react";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { submitQuizAction } from "./actions";

/** Une question à la fois, quatre réponses au pouce ; on peut revenir en arrière tant que le QCM n'est pas rendu. */
export function QuizForm({ quizId, questions }: { quizId: string; questions: { text: string; answers: string[] }[] }) {
  const [at, setAt] = useState(0);
  const [picks, setPicks] = useState<(number | null)[]>(() => questions.map(() => null));
  const [error, setError] = useState<string | null>(null);
  const [sending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const q = questions[at]!;
  const last = at === questions.length - 1;
  const go = (n: number) => {
    setAt(n);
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
        else window.scrollTo({ top: 0 });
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
              onChange={() => setPicks((p) => p.map((x, j) => (j === at ? i : x)))}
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
