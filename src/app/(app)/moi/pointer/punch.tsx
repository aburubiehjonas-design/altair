"use client";
import { useActionState, useState } from "react";
import type { FormState } from "@/components/ui/action-form";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { qrPunchAction } from "../../pointeuse/actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SignaturePad } from "@/components/ui/signature-pad";

const KIND_CLASS: Record<ClockKind, string> = {
  in: "bg-success",
  out: "bg-danger",
  break_start: "bg-warning",
  break_end: "bg-accent",
};

export function QrPunch({
  establishmentId,
  token,
  next,
}: {
  establishmentId: string;
  token: string;
  next: ClockKind[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(sansCoupure(qrPunchAction), {
    status: "idle",
    message: null,
  } as FormState);
  const actionSubmit = useKeptSubmit(state, action);
  // RH-08 (v0.542) : signature au doigt à chaque pointage, comme à la borne.
  const [signature, setSignature] = useState("");
  return (
    <form action={action} onSubmit={actionSubmit} className="mt-4 grid gap-3">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="token" value={token} />
      {state.status === "success" && (
        <p
          role="status"
          className="rounded-tile border border-success/25 bg-success/8 px-4 py-3 text-sm font-medium text-success"
          data-qr-done
        >
          {state.message}
        </p>
      )}
      {state.status === "error" && (
        <p
          role="alert"
          className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-medium text-danger"
        >
          {state.message}
        </p>
      )}
      {state.status !== "success" && next.length > 0 && (
        <SignaturePad name="signature" label="Signez pour pointer" onChange={setSignature} />
      )}
      {state.status !== "success" &&
        next.map((k) => (
          <button
            key={k}
            type="submit"
            name="kind"
            value={k}
            disabled={pending || !signature}
            className={`h-14 w-full rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} disabled:opacity-50`}
          >
            {CLOCK_KIND_LABEL[k]}
          </button>
        ))}
      {state.status !== "success" && !next.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </form>
  );
}
