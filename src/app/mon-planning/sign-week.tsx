"use client";
import { ActionForm } from "@/components/ui/action-form";
import { SignaturePad } from "@/components/ui/signature-pad";
import { signMyWeekAction } from "./actions";

/** Signature du planning de la semaine (v0.265) : tracé au doigt, envoyé avec la date de la semaine. */
export function SignWeekForm({ date, again }: { date: string; again: boolean }) {
  return (
    <section className="mt-4 rounded-[16px] border border-accent/40 bg-surface px-4 py-4 shadow-xs" data-sign-week>
      <h2 className="text-[15px] font-bold text-fg">{again ? "Planning modifié : signez à nouveau" : "Signer mon planning de la semaine"}</h2>
      <p className="mb-3 text-xs text-muted">En signant, vous confirmez avoir pris connaissance de vos horaires de la semaine.</p>
      <ActionForm action={signMyWeekAction} hidden={{ date }} submit="Signer mon planning" className="space-y-3"
        buttonClass="inline-flex h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">
        <SignaturePad name="drawing" label="Votre signature" />
      </ActionForm>
    </section>
  );
}
