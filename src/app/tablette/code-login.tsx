"use client";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { codeStartAction } from "./actions";
import { PinPad } from "./pin-pad";

/** Tablette ou téléphone HACCP : un seul code, celui de l'établissement. Aucun salarié à choisir. */
export function CodeLogin({ establishment }: { establishment: string }) {
  const router = useRouter();
  return (
    <div className="mx-auto w-full max-w-sm" data-haccp-code-login>
      <div className="mb-6 flex flex-col items-center text-center">
        <span className="mb-3 grid h-16 w-16 place-items-center rounded-2xl bg-accent-soft text-accent"><LockKeyhole className="h-8 w-8" aria-hidden /></span>
        <h1 className="text-xl font-semibold">HACCP · {establishment}</h1>
        <p className="mt-1 text-sm text-muted">Tapez le code de l&apos;établissement</p>
      </div>
      <PinPad onSubmit={async (pin) => {
        const r = await codeStartAction({ pin });
        if (r.ok) { router.replace("/haccp"); router.refresh(); return null; }
        return r.message;
      }} />
      <p className="mt-5 text-center text-xs text-muted">Code oublié ? Le responsable le retrouve ou le change dans ALTAIR : HACCP, « Tablettes et téléphones ».</p>
    </div>
  );
}
