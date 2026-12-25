"use client";
import { Img } from "@/components/ui/img";
import { ActionForm } from "@/components/ui/action-form";
import { SignaturePad } from "@/components/ui/signature-pad";
import { signMyPeriodAction } from "./actions";

const btn =
  "inline-flex min-h-11 w-full py-1.5 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";

/**
 * Signature d'une période (v0.272). Première fois : le salarié trace sa signature, gardée ensuite.
 * Les fois suivantes : sa signature gardée est affichée et il signe d'un bouton.
 */
export function SignPeriodForm({
  period,
  start,
  hash,
  onFile,
}: {
  period: string;
  start: string;
  /** Empreinte des horaires affichés au-dessus. */
  hash: string;
  onFile: string | null;
}) {
  return (
    <ActionForm
      action={signMyPeriodAction}
      hidden={{ periode: period, debut: start, empreinte: hash }}
      submit="Je signe mes horaires"
      pending="Signature…"
      className="space-y-3"
      buttonClass={btn}
    >
      {onFile ? (
        <div className="rounded-xl border border-border bg-surface-2 px-3 py-2" data-signature-on-file>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Votre signature</p>
          <Img src={onFile} alt="Votre signature enregistrée" className="mx-auto h-16 object-contain" />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            Première signature : tracez-la une fois, elle sera gardée et réutilisée à chaque signature.
          </p>
          <SignaturePad name="drawing" label="Votre signature" />
        </>
      )}
    </ActionForm>
  );
}
