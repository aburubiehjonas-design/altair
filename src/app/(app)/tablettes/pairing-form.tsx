"use client";
import { useActionState, type ReactNode } from "react";
import { Alert } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import type { PairingState } from "./pairing";

const IDLE: PairingState = { status: "idle", message: null };
const STORE_APP_OF_MODE: Record<string, string> = {
  pointeuse: "ALTAIR - POINTEUSE",
  haccp: "ALTAIR - HACCP",
  achats: "ALTAIR - COMMANDE",
};

/** Formulaire qui affiche le code d'appairage, son lien et son QR code (à scanner avec l'appareil photo de la tablette). */
export function PairingForm({
  action,
  children,
  submit,
  hidden,
  buttonClass,
  className,
}: {
  action: (s: PairingState, f: FormData) => Promise<PairingState>;
  children?: ReactNode;
  submit: string;
  hidden?: Record<string, string>;
  buttonClass?: string;
  className?: string;
}) {
  const [s, a, pending] = useActionState(sansCoupure(action), IDLE);
  // Application des stores du module (v0.343), où l'appareil se lie avec ce code.
  const app = hidden?.mode ? STORE_APP_OF_MODE[hidden.mode] : undefined;
  return (
    <div>
      <form action={a} className={className ?? "space-y-3"}>
        {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {children}
        <button
          type="submit"
          disabled={pending}
          className={
            buttonClass ??
            "inline-flex h-10 items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50"
          }
        >
          {pending ? "Création du code…" : submit}
        </button>
      </form>
      <div aria-live="polite">
        {s.status === "error" && s.message && (
          <div className="mt-3">
            <Alert tone="danger" title={s.message} />
          </div>
        )}
        {s.status === "success" && s.code && (
          <div
            className="mt-3 flex flex-wrap items-center gap-4 rounded-2xl border border-accent/40 bg-accent-soft p-4"
            data-pairing-code={s.code}
          >
            {s.qrSvg && (
              <div
                className="h-36 w-36 shrink-0 rounded-lg bg-white p-2"
                dangerouslySetInnerHTML={{ __html: s.qrSvg }}
              />
            )}
            <div className="min-w-0 flex-1 text-sm">
              <p className="text-muted">
                {app ? (
                  <>
                    Dans l&apos;application <span className="text-fg">{app}</span>, touchez « Appairer avec un QR code
                    ou un code », ou ouvrez <span className="font-mono text-fg">{s.url?.replace(/\?.*$/, "")}</span>{" "}
                    dans le navigateur, et tapez :
                  </>
                ) : (
                  <>
                    Sur la tablette ou le téléphone, ouvrez{" "}
                    <span className="font-mono text-fg">{s.url?.replace(/\?.*$/, "")}</span> et tapez :
                  </>
                )}
              </p>
              <p className="my-2 font-mono text-3xl font-semibold tracking-[0.2em]">{s.code}</p>
              <p className="text-xs text-muted">{s.message} Ou scannez le QR code.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
