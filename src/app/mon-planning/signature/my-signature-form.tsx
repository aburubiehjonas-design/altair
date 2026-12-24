"use client";
import { Img } from "@/components/ui/img";
import { useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { SignaturePad } from "@/components/ui/signature-pad";
import { Input } from "@/components/ui/primitives";
import { saveMySignatureAction } from "../actions";

const primary =
  "inline-flex min-h-11 w-full py-1.5 items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
const label = "mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted";

/** Ma signature (v0.286) : signature gardée (ou cadre à tracer), « Refaire ma signature », paraphe automatique modifiable. */
export function MySignatureForm({
  dataUrl,
  initials,
  autoInitials,
  custom,
}: {
  dataUrl: string | null;
  initials: string;
  autoInitials: string;
  custom: boolean;
}) {
  const [redo, setRedo] = useState(!dataUrl);
  return (
    <ActionForm
      action={saveMySignatureAction}
      submit="Enregistrer"
      pending="Enregistrement…"
      buttonClass={primary}
      className="space-y-4"
    >
      <div>
        <span className={label}>Ma signature</span>
        {redo ? (
          <SignaturePad name="drawing" label="Tracez votre signature avec le doigt" />
        ) : (
          <div
            className="flex h-28 items-center justify-center rounded-xl border border-dashed border-border-strong bg-white"
            data-my-signature
          >
            <Img src={dataUrl!} alt="Ma signature" className="max-h-24 max-w-full object-contain" />
          </div>
        )}
      </div>
      <div>
        <label htmlFor="my-ini" className={label}>
          Mon paraphe (automatique)
        </label>
        <Input
          id="my-ini"
          name="initials"
          autoComplete="off"
          autoCapitalize="characters"
          defaultValue={custom ? initials : ""}
          placeholder={autoInitials}
          maxLength={12}
          className="w-28 font-semibold"
          data-my-initials
        />
        <p className="mt-1 text-xs text-muted">
          Laissé vide : « {autoInitials} ». Il figure en bas de chaque page de vos contrats et avenants.
        </p>
      </div>
      {dataUrl && (
        <button
          type="button"
          onClick={() => setRedo(!redo)}
          className="inline-flex min-h-11 w-full py-1.5 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong"
        >
          {redo ? "Garder ma signature actuelle" : "Refaire ma signature"}
        </button>
      )}
    </ActionForm>
  );
}
