"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { QUIZ_DAYS, QUIZ_SIZES, quizDaysLabel } from "@/lib/administratif/sales-steps";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { OpenedSince } from "@/components/ui/opened-since";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { saveQuizAction } from "../actions";

const pill =
  "relative inline-flex h-11 cursor-pointer items-center justify-center rounded-btn border border-border-strong bg-surface px-3.5 text-sm font-semibold hover:bg-surface-2 has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent has-disabled:cursor-default";
const cover = "absolute inset-0 h-full w-full cursor-pointer opacity-0";
const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

/** Combien de questions, quels jours, quels postes : tout se règle d'un toucher, puis « Activer ». */
export function SettingsForm({
  establishmentId,
  enabled,
  initial,
  positions,
  manage,
  hire,
}: {
  establishmentId: string;
  enabled: boolean;
  initial: { size: number; days: number[]; positions: string[] };
  positions: { position: string; count: number }[];
  manage: boolean;
  hire: boolean;
}) {
  const [size, setSize] = useState(initial.size);
  const [days, setDays] = useState(initial.days);
  const [who, setWho] = useState(initial.positions);
  const [s, a, pending] = useActionState(
    sansCoupure((p: FormState, f: FormData) => saveQuizAction(p, f)),
    IDLE,
  );
  const submit = useKeptSubmit(s, a);
  return (
    <form onSubmit={submit} className="space-y-5" data-quiz-settings>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <OpenedSince />
      <fieldset disabled={!manage}>
        <legend className="mb-2 font-semibold">Combien de questions</legend>
        <div className="flex flex-wrap gap-2">
          {QUIZ_SIZES.map((n) => (
            <label key={n} className={pill}>
              <input
                type="radio"
                name="size"
                value={n}
                checked={size === n}
                onChange={() => setSize(n)}
                className={cover}
              />
              {n} questions
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={!manage}>
        <legend className="mb-2 font-semibold">Quels jours</legend>
        <div className="flex flex-wrap gap-1.5">
          {QUIZ_DAYS.map((d, i) => (
            <label key={d} className={pill}>
              <input
                type="checkbox"
                name="days"
                value={i + 1}
                checked={days.includes(i + 1)}
                onChange={() => setDays(toggle(days, i + 1))}
                className={cover}
                aria-label={d}
              />
              <span aria-hidden>{d.charAt(0).toUpperCase() + d.slice(1, 3)}</span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-muted" aria-live="polite">
          {quizDaysLabel(days)}
        </p>
      </fieldset>
      <fieldset disabled={!manage}>
        <legend className="mb-2 font-semibold">Pour qui</legend>
        {positions.length ? (
          <div className="flex flex-wrap gap-2">
            {positions.map((p) => (
              <label key={p.position} className={pill}>
                <input
                  type="checkbox"
                  name="positions"
                  value={p.position}
                  checked={who.includes(p.position)}
                  onChange={() => setWho(toggle(who, p.position))}
                  className={cover}
                  aria-label={p.position}
                />
                {p.position}
                <span className="num ml-1.5 font-normal" aria-hidden>
                  {p.count}
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">
            Donnée manquante : aucun salarié avec un contrat dans cet établissement.
            {manage && " Le QCM s'active dès qu'il y en a un."}
            {hire && (
              <Link
                href={`/equipe/nouveau?e=${establishmentId}`}
                className="flex min-h-11 items-center font-semibold text-accent hover:underline"
              >
                Ajouter un salarié
              </Link>
            )}
          </p>
        )}
      </fieldset>
      {manage && (
        <div className="flex flex-wrap gap-2">
          {/* Sans poste à cocher, activer répondait toujours « Choisissez au moins un poste » (C05-130). */}
          {positions.length > 0 && (
            <button
              type="submit"
              name="enable"
              value="1"
              disabled={pending}
              className={buttonClass("primary", "md") + " h-11 flex-1"}
            >
              {pending ? "Enregistrement…" : enabled ? "Enregistrer" : "Activer le QCM"}
            </button>
          )}
          {enabled && (
            <button
              type="submit"
              name="enable"
              value="0"
              disabled={pending}
              className={buttonClass("secondary", "md") + " h-11"}
            >
              Arrêter
            </button>
          )}
        </div>
      )}
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
