"use client";
import { useActionState, useEffect } from "react";
import { Send } from "lucide-react";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { showToast } from "@/components/ui/toast";
import { linkButton } from "../link-button";

/** Un bouton, une action, le résultat dit en bas de l'écran. */
export function OneClick({
  action,
  hidden,
  label,
  pendingLabel,
  icon = false,
}: {
  action: (p: FormState, f: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
  label: string;
  pendingLabel: string;
  icon?: boolean;
}) {
  const [s, a, pending] = useActionState(sansCoupure(action, { uneFois: true }), IDLE);
  const submit = useKeptSubmit(s, a);
  useEffect(() => {
    if (s.status === "success" && s.message) showToast(s.message);
  }, [s]);
  return (
    <form onSubmit={submit}>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" disabled={pending} className={linkButton("secondary", "max-sm:w-full")}>
        {icon && <Send className="h-4 w-4" aria-hidden />}
        {pending ? pendingLabel : label}
      </button>
      <p aria-live="polite" className="text-sm text-danger empty:hidden">
        {s.status === "error" ? s.message : null}
      </p>
    </form>
  );
}
