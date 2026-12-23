"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, CircleHelp, X } from "lucide-react";
import { pageHelpAction, type PageHelpContent } from "@/app/(app)/aide/actions";
import { buttonClass } from "@/components/ui/primitives";
import { GuideSteps, TermText } from "./steps";

const OPEN = "altair:aide";
const helpHref = (path: string) => (path === "/aide" ? path : `/aide?${new URLSearchParams({ depuis: path })}`);

/**
 * Ouvre l'aide de la page. C'est un vrai lien vers la page Aide : sans JavaScript, ou si le volet n'est pas là, il mène au
 * même contenu. `tablet` : une tablette de cuisine n'a pas la page Aide, donc un simple bouton.
 */
export function HelpTrigger({ variant, tablet = false }: { variant: "icon" | "line"; tablet?: boolean }) {
  const path = usePathname() ?? "/";
  // La page Aide est déjà l'aide.
  if (path === "/aide" || path.startsWith("/aide/")) return null;
  const open = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || !document.querySelector("[data-page-help]")) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent(OPEN));
  };
  const icon = variant === "icon";
  const className = icon
    ? "h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11 " +
      (tablet ? "grid" : "hidden sm:grid")
    : "inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-muted hover:text-accent";
  const props = {
    onClick: open,
    className,
    "data-help-trigger": variant,
    ...(icon ? { "aria-label": "Aide sur cette page", title: "Aide sur cette page" } : {}),
  };
  const content = (
    <>
      <CircleHelp className={icon ? "h-[18px] w-[18px]" : "h-4 w-4"} aria-hidden />
      {!icon && "Besoin d'aide sur cette page ?"}
    </>
  );
  return tablet ? (
    <button type="button" {...props}>
      {content}
    </button>
  ) : (
    <Link prefetch={false} href={helpHref(path)} {...props}>
      {content}
    </Link>
  );
}

type State = { path: string; content: PageHelpContent | null; failed: boolean };

/**
 * Volet d'aide de la page ouverte (audit 360° du 23/12/2026) : les gestes de cette page, étape par étape, et ses mots
 * expliqués. À l'ordinateur il reste ouvert à droite pendant qu'on suit les étapes, même en changeant de page ; au
 * téléphone il monte du bas. Rien n'est chargé tant qu'on ne l'ouvre pas.
 */
export function PageHelp({ tablet = false }: { tablet?: boolean }) {
  const path = usePathname() ?? "/";
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [slug, setSlug] = useState<string | null>(null);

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
      setState({ path, content: null, failed: false });
      pageHelpAction(path).then(
        (content) => setState((s) => (s?.path === path ? { path, content, failed: false } : s)),
        () => setState((s) => (s?.path === path ? { path, content: null, failed: true } : s)),
      );
    };
    window.addEventListener(OPEN, onOpen);
    return () => window.removeEventListener(OPEN, onOpen);
  }, [path]);

  const close = () => {
    dialog.current?.close();
    back.current?.focus?.();
  };
  const guide = state?.content?.guides.find((g) => g.slug === slug) ?? null;
  const moved = !!state && state.path !== path;
  const empty = !!state?.content && !state.content.guides.length && !state.content.terms.length;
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
      className="print:hidden fixed inset-x-0 bottom-0 top-auto z-50 m-0 max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/40 open:flex open:flex-col sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[380px] sm:rounded-3xl xl:top-4 xl:max-h-none"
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
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN))}
                  className="mb-3 min-h-11 text-sm font-medium text-accent hover:underline"
                >
                  Voir l&apos;aide de la nouvelle page
                </button>
              )}
              {state.content.guides.length > 0 && (
                <ul className="-mx-2" data-page-guides>
                  {state.content.guides.map((g) => (
                    <li key={g.slug}>
                      <button
                        type="button"
                        onClick={() => show(g.slug)}
                        className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-body font-medium text-fg hover:bg-surface-2"
                      >
                        <span className="min-w-0 flex-1">{g.title}</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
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
      {!tablet && (
        <div className="grid grid-cols-2 gap-2 border-t border-border px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
          <Link prefetch={false} href={helpHref(path)} onClick={close} className={buttonClass("secondary")}>
            Toute l&apos;aide
            <ArrowRight className="h-4 w-4 max-sm:hidden" aria-hidden />
          </Link>
          <Link
            prefetch={false}
            href={`/idees?${new URLSearchParams({ depuis: path, type: "question" })}`}
            onClick={close}
            className={buttonClass("secondary")}
            data-help-ask
          >
            Une question
          </Link>
        </div>
      )}
    </dialog>
  );
}
