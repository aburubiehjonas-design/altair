"use client";
import { useRef, useSyncExternalStore, type FormEvent, type MouseEvent } from "react";
import { TriangleAlert } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

/**
 * Confirmation unique (UX-19, lot 3 UX) : une seule fenêtre pour toutes les suppressions et actions sensibles, à la place
 * de la boîte du navigateur (window.confirm, interdite par le lint). Une phrase qui dit la conséquence, « Annuler » qui a
 * le focus, le bouton d'action à droite. `ConfirmHost` est posé une fois dans la mise en page racine.
 */
export interface ConfirmOptions {
  message: string;
  confirmLabel?: string;
  title?: string;
  danger?: boolean;
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };
let pending: Pending | null = null;
let hosted = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Ouvre la confirmation ; vrai si la personne confirme. Sans hôte monté (cas improbable), repli sur la boîte du navigateur. */
export function askConfirm(opts: ConfirmOptions | string): Promise<boolean> {
  const o = typeof opts === "string" ? { message: opts } : opts;
  if (!hosted) return Promise.resolve(globalThis.confirm?.(o.message) ?? false); // eslint-disable-line no-restricted-properties -- repli sans hôte monté
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...o, resolve };
    emit();
  });
}

/**
 * `onSubmit` d'un formulaire à confirmer : bloque l'envoi, demande, puis renvoie le même formulaire (même bouton) si
 * la personne confirme. Le second passage n'est pas redemandé. `then` : suite du gestionnaire (ActionForm).
 */
export function confirmSubmit(
  e: FormEvent<HTMLFormElement>,
  opts: ConfirmOptions | string,
  then?: (e: FormEvent<HTMLFormElement>) => void,
): void {
  const form = e.currentTarget;
  if (form.dataset.confirmed === "1") {
    delete form.dataset.confirmed;
    then?.(e);
    return;
  }
  e.preventDefault();
  const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
  void askConfirm(opts).then((ok) => {
    if (!ok) return;
    form.dataset.confirmed = "1";
    form.requestSubmit(submitter && form.contains(submitter) ? (submitter as HTMLButtonElement) : undefined);
  });
}

/** `onClick` d'un bouton d'envoi à confirmer (formulaire avec plusieurs boutons). */
export function confirmClick(e: MouseEvent<HTMLButtonElement>, opts: ConfirmOptions | string): void {
  const btn = e.currentTarget;
  if (btn.dataset.confirmed === "1") {
    delete btn.dataset.confirmed;
    return;
  }
  e.preventDefault();
  void askConfirm(opts).then((ok) => {
    if (!ok) return;
    btn.dataset.confirmed = "1";
    if (btn.form) btn.form.requestSubmit(btn);
    else btn.click();
  });
}

export function ConfirmHost() {
  const current = useSyncExternalStore(
    subscribe,
    () => pending,
    () => null,
  );
  const box = useRef<HTMLDialogElement>(null);
  const done = (ok: boolean) => {
    const p = pending;
    pending = null;
    box.current?.close();
    emit();
    p?.resolve(ok);
  };
  return (
    <dialog
      ref={(el) => {
        // Rappelée à chaque rendu (fonction nouvelle) : compte l'hôte monté et ouvre la fenêtre quand une question arrive.
        box.current = el;
        if (!el) return;
        hosted += 1;
        if (current && !el.open) el.showModal();
        return () => {
          hosted -= 1;
        };
      }}
      data-confirm-dialog
      aria-labelledby="confirm-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        done(false);
      }}
      className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      {current && (
        <div className="p-6">
          <div className="flex items-start gap-3">
            {current.danger !== false && (
              <span
                aria-hidden
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-danger/10 text-danger"
              >
                <TriangleAlert className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              <h2 id="confirm-dialog-title" className="text-lg font-bold">
                {current.title ?? "Confirmer"}
              </h2>
              <p className="mt-1 text-sm text-muted">{current.message}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              autoFocus
              onClick={() => done(false)}
              className={buttonClass("secondary", "md")}
              data-confirm-cancel
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => done(true)}
              className={buttonClass(current.danger === false ? "primary" : "danger", "md")}
              data-confirm-ok
            >
              {current.confirmLabel ?? "Confirmer"}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
