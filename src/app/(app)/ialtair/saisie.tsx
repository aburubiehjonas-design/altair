"use client";
import { useActionState, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { IDLE } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { cn } from "@/components/ui/cn";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { demanderAction } from "./actions";

/** « ? » ne passe jamais seul à la ligne. */
const insecable = (q: string) => q.replace(/ \?/g, "\u00a0?");

export interface Exemple {
  sujet: string;
  question: string;
}

/**
 * Champ de question d'IA.LTAIR, avec ses exemples ou ses questions suivantes : chaque bouton envoie sa question. Entrée envoie, Maj + Entrée va à la ligne. Une coupure réseau garde le texte.
 */
export function Saisie({
  conversation = "",
  exemples = [],
  suites = [],
  dernier,
  debut = "",
  max,
  indice = "Votre question",
}: {
  conversation?: string;
  exemples?: Exemple[];
  suites?: string[];
  /** Dernière question posée : l'écran s'y place quand sa réponse arrive. */
  dernier?: string;
  debut?: string;
  max: number;
  /** Exemple grisé du champ, à l'accueil : un sujet que cette personne peut demander. */
  indice?: string;
}) {
  const [s, envoyer, occupe] = useActionState(sansCoupure(demanderAction, { uneFois: true }), IDLE);
  const garde = useKeptSubmit(s, envoyer);
  const [dite, setDite] = useState("");
  const posee = useRef("");
  const champ = useRef<HTMLTextAreaElement>(null);
  const attente = useRef<HTMLDivElement>(null);
  const accueil = !dernier;

  // Réponse arrivée : champ vidé, écran placé sur la question.
  useEffect(() => {
    if (!dernier) return;
    // Une question commencée pendant le calcul reste dans le champ.
    if (champ.current && champ.current.value.trim() === posee.current) {
      champ.current.value = "";
      champ.current.style.height = "";
    }
    document.getElementById(`q-${dernier}`)?.scrollIntoView({ block: "start" });
    // À la souris, la question suivante se tape tout de suite ; au doigt, le clavier ne s'ouvre pas sur la réponse.
    if (matchMedia("(pointer: fine)").matches) champ.current?.focus({ preventScroll: true });
  }, [dernier]);
  useEffect(() => {
    if (occupe && !accueil) attente.current?.scrollIntoView({ block: "center" });
  }, [occupe, accueil]);

  const grandir = () => {
    const c = champ.current;
    if (!c) return;
    c.style.height = "auto";
    c.style.height = `${Math.min(c.scrollHeight, 160)}px`;
  };
  const touche = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!occupe && e.currentTarget.value.trim()) e.currentTarget.form?.requestSubmit();
  };

  return (
    <form
      action={envoyer}
      onSubmit={(e) => {
        const b = (e.nativeEvent as SubmitEvent).submitter;
        const propre = b instanceof HTMLButtonElement && b.name === "question" ? b.value : (champ.current?.value ?? "");
        if (occupe || !propre.trim()) {
          e.preventDefault();
          champ.current?.focus();
          return;
        }
        posee.current = propre.trim();
        setDite(posee.current);
        garde(e);
      }}
      className={accueil ? "block space-y-5" : "contents"}
      data-saisie
    >
      <input type="hidden" name="conversation" value={conversation} />
      {!accueil && (
        <div ref={attente} role="status" className="scroll-mb-40">
          {dite && !occupe && <span className="sr-only">Réponse affichée.</span>}
          {occupe && (
            <div className="space-y-3">
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-[1.1rem] rounded-br-md bg-accent px-4 py-2.5 text-body text-white">
                {dite}
              </p>
              <p className="flex items-center gap-2 text-sm text-muted">
                <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden /> Je lis vos données…
              </p>
            </div>
          )}
        </div>
      )}
      <div
        className={cn(
          "print:hidden",
          !accueil &&
            "sticky bottom-[var(--tabbar-h)] z-20 -mx-4 border-t border-border bg-canvas/95 px-4 pb-3 pt-3 sm:mx-0 sm:px-0",
        )}
      >
        {suites.length > 0 && (
          <div
            className="mb-2.5 flex gap-2 overflow-x-auto pb-0.5 sm:flex-wrap"
            role="group"
            aria-label="Questions suivantes"
          >
            {suites.map((q) => (
              <button
                key={q}
                name="question"
                value={q}
                disabled={occupe}
                className="min-h-9 shrink-0 rounded-full border border-border bg-surface px-3.5 text-left text-sm text-fg hover:border-accent/50 hover:bg-surface-2 disabled:opacity-60 pointer-coarse:min-h-11"
              >
                {insecable(q)}
              </button>
            ))}
          </div>
        )}
        {s.status === "error" && s.message && (
          <p role="alert" className="mb-2 rounded-tile bg-danger/12 px-3 py-2 text-sm font-medium text-danger">
            {s.message}
          </p>
        )}
        <div className="relative">
          <label htmlFor="question" className="sr-only">
            Votre question
          </label>
          <textarea
            ref={champ}
            id="question"
            name="question"
            rows={1}
            maxLength={max}
            defaultValue={debut}
            enterKeyHint="send"
            autoComplete="off"
            onInput={grandir}
            onKeyDown={touche}
            placeholder={accueil ? indice : "Autre question"}
            className="block max-h-40 min-h-14 w-full resize-none rounded-[1.25rem] border border-border-strong bg-surface py-4 pl-4 pr-16 text-body leading-6 text-fg shadow-sm placeholder:text-muted sm:pl-5"
          />
          <button
            type="submit"
            aria-label="Envoyer la question"
            disabled={occupe}
            className="absolute bottom-1.5 right-1.5 grid h-11 w-11 place-items-center rounded-full bg-accent text-white hover:opacity-90 disabled:opacity-70"
          >
            {occupe ? (
              <LoaderCircle className="h-5 w-5 motion-safe:animate-spin" aria-hidden />
            ) : (
              <ArrowUp className="h-5 w-5" aria-hidden />
            )}
          </button>
        </div>
        {accueil && occupe && (
          <p role="status" className="mt-2 text-sm text-muted">
            Je lis vos données…
          </p>
        )}
      </div>
      {accueil && exemples.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="Questions proposées">
          {exemples.map((e) => (
            <button
              key={e.question}
              name="question"
              value={e.question}
              disabled={occupe}
              className="flex min-h-18 flex-col justify-center rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 text-left shadow-xs hover:border-accent/50 hover:bg-surface-2 disabled:opacity-60"
            >
              <span className="text-xs font-medium text-muted">{e.sujet}</span>
              <span className="mt-0.5 text-sm font-semibold leading-snug text-fg">{insecable(e.question)}</span>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
