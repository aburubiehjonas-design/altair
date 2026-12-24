"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { showToast } from "@/components/ui/toast";

type Action = (p: FormState, f: FormData) => Promise<FormState>;
const Hidden = ({ values }: { values: Record<string, string> }) =>
  Object.entries(values).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

/** Fenêtre d'ajout ou de modification (étape, question) : se ferme quand c'est enregistré, avec un retrait facultatif. */
export function EditDialog({
  title,
  hidden,
  save,
  submit,
  remove,
  onClose,
  loadedAt,
  children,
}: {
  title: string;
  hidden: Record<string, string>;
  save: Action;
  submit: string;
  remove?: { action: Action; label: string; confirm: string };
  onClose: () => void;
  /** Prévenir si une autre personne l'a modifiée depuis l'arrivée de ces données. */
  loadedAt?: RefObject<number>;
  children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  const close = () => dialog.current?.close();
  const [s, a, pending] = useActionState(async (p: FormState, f: FormData) => {
    const r = await sansCoupure(save, { uneFois: true })(p, f);
    if (r.status === "success") {
      if (r.message) showToast(r.message);
      close();
    }
    return r;
  }, IDLE);
  const onSubmit = useKeptSubmit(s, a);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && close()}
      className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
      data-edit-dialog
    >
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        <button
          type="button"
          onClick={close}
          aria-label="Fermer"
          className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto px-5 py-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <Hidden values={hidden} />
          {loadedAt && <OpenedSince loadedAt={loadedAt} />}
          {children}
          <button type="submit" disabled={pending} className={buttonClass("primary", "md") + " h-11 w-full"}>
            {pending ? "Enregistrement…" : submit}
          </button>
          <div aria-live="polite">{s.status === "error" && <Alert tone="danger" title={s.message ?? ""} />}</div>
        </form>
        {remove && <RemoveForm {...remove} hidden={hidden} done={close} />}
      </div>
    </dialog>
  );
}

function RemoveForm({
  action,
  label,
  confirm,
  hidden,
  done,
}: {
  action: Action;
  label: string;
  confirm: string;
  hidden: Record<string, string>;
  done: () => void;
}) {
  const [s, a, pending] = useActionState(async (p: FormState, f: FormData) => {
    const r = await sansCoupure(action)(p, f);
    if (r.status === "success") {
      if (r.message) showToast(r.message);
      done();
    }
    return r;
  }, IDLE);
  const submit = useKeptSubmit(s, a);
  return (
    <form onSubmit={(e) => confirmSubmit(e, confirm, submit)} className="mt-2 text-center">
      <Hidden values={hidden} />
      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-muted hover:text-danger"
      >
        {label}
      </button>
      <div aria-live="polite">{s.status === "error" && <Alert tone="danger" title={s.message ?? ""} />}</div>
    </form>
  );
}
