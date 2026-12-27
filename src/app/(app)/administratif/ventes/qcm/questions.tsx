"use client";
import { startTransition, useId, useState } from "react";
import { CircleCheck, Pencil, Plus } from "lucide-react";
import type { QuizQuestion } from "@/lib/administratif/sales-steps";
import { ActionForm } from "@/components/ui/action-form";
import { useLoadedAt } from "@/components/ui/opened-since";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { linkButton } from "../../link-button";
import { redrawAction, removeQuestionAction, saveQuestionAction } from "../actions";
import { EditDialog } from "../edit-dialog";

type Step = { id: string; title: string };
const EMPTY: QuizQuestion = { key: "", stepId: null, text: "", answers: ["", "", "", ""] };
const FIRST = 3;

/** Questions du prochain QCM : les relire, les corriger, en tirer d'autres ou écrire les siennes. */
export function Questions({
  questions,
  steps,
  establishmentId,
  manage,
}: {
  questions: QuizQuestion[];
  steps: Step[];
  establishmentId: string;
  manage: boolean;
}) {
  const uid = useId();
  const loadedAt = useLoadedAt(questions);
  const [draft, show] = useState<QuizQuestion | null>(null);
  // La liste entière est redessinée avec la fenêtre : le toucher répond d'abord, la fenêtre suit (C05-095).
  const setDraft = (d: QuizQuestion | null) => startTransition(() => show(d));
  const [all, setAll] = useState(false);
  const written = !!draft?.key.startsWith("q:");
  const shown = all ? questions : questions.slice(0, FIRST);
  return (
    <>
      {manage && (
        <div className="mb-4 flex flex-wrap gap-2">
          <ActionForm
            action={redrawAction}
            hidden={{ establishmentId }}
            submit="Autres questions"
            pending="Tirage…"
            buttonClass={linkButton()}
            className="space-y-2"
          />
          <button type="button" onClick={() => setDraft(EMPTY)} className={linkButton()}>
            <Plus className="h-4 w-4" aria-hidden />
            Écrire une question
          </button>
        </div>
      )}
      <ol className="divide-y divide-border">
        {shown.map((q, i) => (
          <li key={q.key} className="py-4 first:pt-0" data-question={q.key}>
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 break-words font-semibold">
                {i + 1}. {q.text}
              </p>
              <span className="flex shrink-0 items-center gap-1">
                <Badge className="max-sm:hidden">
                  {q.key.startsWith("q:")
                    ? "Écrite par vous"
                    : `Étape ${steps.findIndex((s) => s.id === q.stepId) + 1}`}
                </Badge>
                {manage && (
                  <button
                    type="button"
                    onClick={() => setDraft(q)}
                    aria-label={`Modifier la question ${i + 1}`}
                    className="grid h-11 w-11 place-items-center rounded-btn text-accent hover:bg-surface-2"
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </span>
            </div>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {q.answers.map((a, j) => (
                <li
                  key={a}
                  className={
                    j === 0
                      ? "flex min-h-11 items-center gap-2 rounded-btn border border-success/40 bg-success/10 px-3 py-2 text-sm font-semibold"
                      : "flex min-h-11 items-center gap-2 rounded-btn border border-border px-3 py-2 text-sm"
                  }
                >
                  {j === 0 && <CircleCheck className="h-4 w-4 shrink-0 text-success" aria-label="Bonne réponse" />}
                  <span className="min-w-0 break-words">{a}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {questions.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} className={linkButton("secondary", "mt-2 w-full")}>
          {all ? "Réduire" : `Voir les ${questions.length - FIRST} autres questions`}
        </button>
      )}
      {draft && (
        <EditDialog
          title={draft.key ? "Modifier la question" : "Écrire une question"}
          // `questionId` : le texte gardé d'une question ne revient jamais dans une autre (C05-143).
          hidden={{ establishmentId, key: draft.key, questionId: draft.key }}
          save={saveQuestionAction}
          submit={draft.key ? "Enregistrer" : "Ajouter"}
          remove={
            written
              ? { action: removeQuestionAction, label: "Retirer cette question", confirm: "Retirer cette question ?" }
              : undefined
          }
          loadedAt={draft.key ? loadedAt : undefined}
          onClose={() => setDraft(null)}
        >
          <div>
            <Label htmlFor={`${uid}-q`} required>
              Question
            </Label>
            <Input id={`${uid}-q`} name="text" defaultValue={draft.text} required maxLength={240} />
          </div>
          {draft.answers.map((a, i) => (
            <div key={i}>
              <Label htmlFor={`${uid}-${i}`} required>
                {i ? `Mauvaise réponse ${i}` : "Bonne réponse"}
              </Label>
              <Input id={`${uid}-${i}`} name="answers" defaultValue={a} required maxLength={160} />
            </div>
          ))}
          <div>
            <Label htmlFor={`${uid}-s`}>Étape</Label>
            <Select id={`${uid}-s`} name="stepId" defaultValue={draft.stepId ?? ""}>
              <option value="">Aucune en particulier</option>
              {steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </Select>
          </div>
        </EditDialog>
      )}
    </>
  );
}
