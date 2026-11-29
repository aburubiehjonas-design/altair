"use client";
import { useActionState } from "react";
import type { FormState } from "@/components/ui/action-form";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { qrPunchAction } from "../../pointeuse/actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const KIND_CLASS: Record<ClockKind, string> = { in: "bg-success", out: "bg-danger", break_start: "bg-warning", break_end: "bg-accent" };

export function QrPunch({ establishmentId, token, next }: { establishmentId: string; token: string; next: ClockKind[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(qrPunchAction, { status: "idle", message: null } as FormState);
  const actionSubmit = useKeptSubmit(state, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="mt-4 grid gap-3">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="token" value={token} />
      {state.status === "success" && <p role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-success" data-qr-done>{state.message}</p>}
      {state.status === "error" && <p role="alert" className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{state.message}</p>}
      {state.status !== "success" && next.map((k) => (
        <button key={k} type="submit" name="kind" value={k} disabled={pending} className={`h-14 w-full rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} disabled:opacity-50`}>{CLOCK_KIND_LABEL[k]}</button>
      ))}
      {state.status !== "success" && !next.length && <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>}
    </form>
  );
}
