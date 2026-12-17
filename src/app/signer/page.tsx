import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { SignerFlow } from "./signer-flow";

export const metadata: Metadata = { title: "Signature électronique", robots: { index: false } };

export default function SignerPage() {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <AltairMark className="h-12 w-12" />
          <h1 className="mt-3 text-base font-semibold tracking-[0.3em] text-fg">SIGNATURE ÉLECTRONIQUE</h1>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-pop backdrop-blur">
          <SignerFlow />
        </div>
        <p className="mt-4 text-center text-xs text-muted">
          Signature électronique simple : lien personnel et code à usage unique envoyés à votre adresse e-mail. Chaque
          étape est horodatée.
        </p>
      </div>
    </main>
  );
}
