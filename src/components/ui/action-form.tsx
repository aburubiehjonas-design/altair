"use client";
import { copyText } from "@/components/ui/copy-text";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { Alert } from "./primitives";
import { cn } from "./cn";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { inViewport, showToast } from "@/components/ui/toast";

export type FormState = {
  status: "idle" | "success" | "error";
  message: string | null;
  link?: string | null;
  linkLabel?: string | null;
};
export const IDLE: FormState = { status: "idle", message: null };

/** Formulaire branché sur une action serveur : message de retour accessible, bouton désactivé pendant l'envoi, remise à zéro après succès si demandé. */
export function ActionForm({
  action,
  children,
  submit,
  pending = "Enregistrement…",
  reset,
  className,
  buttonClass,
  hidden,
  confirm,
  uneFois,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  children?: ReactNode;
  submit: ReactNode;
  pending?: string;
  reset?: boolean;
  className?: string;
  buttonClass?: string;
  hidden?: Record<string, string>;
  confirm?: string;
  /** Création ou envoi : un renvoi après coupure ou un double toucher n'exécute l'action qu'une fois (`uneSeuleFois`). */
  uneFois?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(action, { uneFois }), IDLE);
  const aSubmit = useKeptSubmit(s, a);
  const ref = useRef<HTMLFormElement>(null);
  const live = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reset && s.status === "success") ref.current?.reset();
  }, [s, reset]);
  // Message hors de l'écran (formulaire en bas de page) : le même accusé de réception en bas de l'écran (UX-22).
  useEffect(() => {
    if (s.status === "success" && s.message && !inViewport(live.current)) showToast(s.message);
  }, [s]);
  return (
    <form
      ref={ref}
      action={a}
      onSubmit={(e) => (confirm ? confirmSubmit(e, confirm, aSubmit) : aSubmit(e))}
      // Un écart demandé (`space-y-0`) remplace celui par défaut : avec les deux classes, c'est `space-y-3` qui gagnait.
      className={cn(!/(^|\s)space-y-/.test(className ?? "") && "space-y-3", className)}
    >
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <button
        type="submit"
        disabled={p}
        className={
          buttonClass ??
          "inline-flex h-10 pointer-coarse:h-12 items-center justify-center rounded-btn bg-accent shadow-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong disabled:opacity-50"
        }
      >
        {p ? pending : submit}
      </button>
      <div aria-live="polite" ref={live}>
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.link && <CopyLink url={s.link} label={s.linkLabel ?? undefined} />}
      </div>
    </form>
  );
}

function CopyLink({
  url,
  label = "Lien à transmettre au salarié (valable 7 jours, une seule utilisation) :",
}: {
  url: string;
  label?: string;
}) {
  return (
    <div className="mt-2 rounded-lg border border-accent/40 bg-accent-soft p-3 text-xs">
      <p className="mb-1 font-medium text-fg">{label}</p>
      <div className="flex gap-2">
        <input
          readOnly
          value={url}
          aria-label="Lien à copier"
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          className="h-8 rounded-md border border-border px-2 hover:border-accent"
          onClick={() => void copyText(url, "Lien copié.")}
        >
          Copier
        </button>
      </div>
    </div>
  );
}
