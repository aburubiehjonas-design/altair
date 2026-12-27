"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, X } from "lucide-react";
import { pageHelpAction, type PageHelpContent } from "@/app/(app)/aide/actions";
import { buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { HELP_OPEN, helpHref } from "./open";
import { GuideSteps, TermText } from "./steps";

type State = {
  path: string;
  intro: string;
  missing: string[] | null;
  content: PageHelpContent | null;
  failed: boolean;
};

/**
 * Chiffres absents de l'écran : null s'il n'y en a pas, sinon les raisons connues, sans doublon (tour 22 de l'aide). Au
 * téléphone, la raison ne se lisait nulle part dans un tableau : elle n'existait qu'au survol de la souris.
 */
function missingOnPage(): string[] | null {
  const main = document.querySelector("main");
  if (!main?.innerText.includes("Donnée manquante")) return null;
  const reasons = [...main.querySelectorAll<HTMLElement>("[data-manque]")].map((e) => e.dataset.manque ?? "");
  return [...new Set(reasons.filter(Boolean))].slice(0, 4);
}

function GestureList({ guides, onPick }: { guides: PageHelpContent["guides"]; onPick: (slug: string) => void }) {
  return (
    <ul className="-mx-2">
      {guides.map((g) => (
        <li key={g.slug}>
          <button
            type="button"
            onClick={() => onPick(g.slug)}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-body font-medium text-fg hover:bg-surface-2"
          >
            <span className="min-w-0 flex-1">{g.title}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Volet d'aide de la page ouverte (audit 360° du 23/12/2026) : les gestes de cette page, étape par étape, et ses mots
 * expliqués. À l'ordinateur il reste ouvert à droite pendant qu'on suit les étapes, même en changeant de page ; au
 * téléphone il monte du bas. `all` : adresse de « Toute l'aide » si ce n'est pas la page Aide, null si elle ne s'ouvre pas. Chargé par `PageHelp` à la première ouverture seulement : il s'ouvre donc dès son arrivée.
 */
export function PageHelpPanel({ tablet = false, all }: { tablet?: boolean; all?: string | null }) {
  const path = usePathname() ?? "/";
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const opened = useRef(false);

  useEffect(() => {
    const onOpen = () => {
      const d = dialog.current;
      if (!d) return;
      back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!d.open) {
        // Écran large : la page se resserre et reste utilisable à côté du volet (globals.css, `data-page-help`). Sinon : fenêtre par-dessus, fond inactif.
        if (window.matchMedia("(min-width: 1280px)").matches) d.show();
        else d.showModal();
      }
      heading.current?.focus();
      setSlug(null);
      // La phrase d'en-tête, coupée à deux lignes au téléphone (et masquée sur tablette HACCP), se lit ici en entier.
      const intro = document.querySelector("[data-page-desc]")?.textContent?.trim() ?? "";
      setState({ path, intro, missing: missingOnPage(), content: null, failed: false });
      pageHelpAction(path).then(
        (content) => setState((s) => (s?.path === path ? { ...s, content } : s)),
        () => setState((s) => (s?.path === path ? { ...s, failed: true } : s)),
      );
    };
    window.addEventListener(HELP_OPEN, onOpen);
    if (!opened.current) {
      opened.current = true;
      onOpen();
    }
    return () => window.removeEventListener(HELP_OPEN, onOpen);
  }, [path]);

  const close = () => {
    dialog.current?.close();
    back.current?.focus?.();
  };
  const guide =
    (state?.content && [...state.content.guides, ...state.content.more].find((g) => g.slug === slug)) ?? null;
  const moved = !!state && state.path !== path;
  const locked = state?.content?.locked ?? null;
  const empty = !!state?.content && !state.content.guides.length && !state.content.terms.length && !locked;
  const show = (next: string | null) => {
    setSlug(next);
    heading.current?.focus();
  };
  return (
    <dialog
      ref={dialog}
      data-page-help
      aria-labelledby="page-help-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
      className="print:hidden fixed inset-x-0 bottom-0 top-auto z-50 m-0 max-h-[80dvh] w-full max-w-[100vw] overflow-hidden rounded-t-sheet border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 open:flex open:flex-col sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[380px] sm:rounded-sheet xl:top-4 xl:max-h-none"
    >
      <div className="flex items-center gap-2 border-b border-border py-3 pl-5 pr-3">
        <h2
          id="page-help-title"
          ref={heading}
          tabIndex={-1}
          className="min-w-0 flex-1 text-lead font-semibold outline-none"
        >
          {guide ? guide.title : "Aide sur cette page"}
        </h2>
        <button
          type="button"
          onClick={close}
          aria-label="Fermer l'aide"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4" aria-live="polite">
        {!state?.content && !state?.failed && <p className="py-6 text-center text-sm text-muted">Chargement…</p>}
        {state?.failed && (
          <p className="py-4 text-sm text-fg" role="alert">
            L&apos;aide n&apos;a pas pu s&apos;ouvrir. Vérifiez votre connexion, puis réessayez.
          </p>
        )}
        {guide ? (
          <>
            <button
              type="button"
              onClick={() => show(null)}
              className="-mt-2 mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted hover:text-fg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Toute l&apos;aide de la page
            </button>
            <GuideSteps guide={guide} />
            {guide.href !== path && (
              <Link
                prefetch={false}
                href={guide.href}
                onClick={() => dialog.current?.matches(":modal") && close()}
                className={`${buttonClass("primary")} mt-5 w-full`}
              >
                Ouvrir « {guide.open} »
              </Link>
            )}
          </>
        ) : (
          state?.content && (
            <>
              {moved && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(HELP_OPEN))}
                  className="mb-3 min-h-11 text-sm font-medium text-accent hover:underline"
                >
                  Voir l&apos;aide de la nouvelle page
                </button>
              )}
              {state.intro && !moved && (
                <p className="mb-3 text-sm leading-relaxed text-fg" data-page-intro>
                  {state.intro}
                </p>
              )}
              {state.missing && !moved && (
                <div className="mb-3 rounded-xl bg-surface-2 p-3 text-sm leading-relaxed" data-page-missing>
                  <p className="font-semibold">Un chiffre manque sur cette page</p>
                  {state.missing.length > 0 ? (
                    <ul className="mt-1 list-disc pl-4">
                      {state.missing.map((m) => (
                        <li key={m}>{m}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1">
                      « Donnée manquante » veut dire qu&apos;ALTAIR n&apos;a pas encore reçu l&apos;information. Il
                      n&apos;invente jamais un chiffre.
                    </p>
                  )}
                </div>
              )}
              {state.content.guides.length > 0 && (
                <div data-page-guides>
                  <GestureList guides={state.content.guides} onPick={show} />
                </div>
              )}
              {state.content.more.length > 0 && (
                <details className="group" data-page-more>
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-accent [&::-webkit-details-marker]:hidden">
                    {pluriel(state.content.more.length, "autre geste", "autres gestes")} sur cette page
                    <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
                  </summary>
                  <GestureList guides={state.content.more} onPick={show} />
                </details>
              )}
              {locked && (
                <div className="text-sm leading-relaxed" data-page-locked>
                  <p>
                    {tablet
                      ? "Ces gestes existent, mais pas depuis cette tablette :"
                      : "Vous pouvez lire cette page. Ces gestes existent, mais votre accès ne les permet pas :"}
                  </p>
                  <ul className="my-2 list-disc pl-5 font-medium">
                    {locked.titles.map((title) => (
                      <li key={title}>{title}</li>
                    ))}
                  </ul>
                  {!tablet && <p className="text-muted">Pour obtenir ce droit, demandez à {locked.who}.</p>}
                </div>
              )}
              {state.content.terms.length > 0 && (
                <section className="mt-4" data-page-terms>
                  <h3 className="mb-1 text-meta font-semibold text-muted">Les mots de cette page</h3>
                  <div className="divide-y divide-border">
                    {state.content.terms.map((t) => (
                      <details key={t.slug} className="group py-1">
                        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
                          {t.term}
                          <ChevronRight
                            className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90"
                            aria-hidden
                          />
                        </summary>
                        <div className="pb-3">
                          <TermText term={t} />
                        </div>
                      </details>
                    ))}
                  </div>
                </section>
              )}
              {empty && (
                <p className="py-2 text-sm leading-relaxed text-muted">
                  Il n&apos;y a pas encore de guide pour cette page.
                  {!tablet && " Cherchez dans toute l'aide, ou posez votre question : ALTAIR vous répond."}
                </p>
              )}
            </>
          )
        )}
      </div>
      {/* Texte très agrandi : les deux boutons passent l'un sous l'autre, leurs mots ne sont plus coupés lettre par lettre. */}
      {!tablet && (
        <div className="flex flex-wrap gap-2 border-t border-border px-5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3">
          {all !== null && (
            <Link
              prefetch={false}
              href={all ?? helpHref(path)}
              onClick={close}
              className={`${buttonClass("secondary")} grow basis-16 px-1! text-center`}
            >
              Toute l&apos;aide
              <ArrowRight className="h-4 w-4 max-sm:hidden" aria-hidden />
            </Link>
          )}
          <Link
            prefetch={false}
            href={`/idees?${new URLSearchParams({ depuis: path, type: "question" })}`}
            onClick={close}
            className={`${buttonClass("secondary")} grow basis-16 px-1! text-center`}
            data-help-ask
          >
            Une question
          </Link>
        </div>
      )}
    </dialog>
  );
}
