import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Nouveau mot de passe", robots: { index: false } };

export default function ResetPage() {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-16 w-16" />
          <h1 className="mt-4 text-xl font-semibold tracking-[0.4em] text-fg">ALTAIR</h1>
          <p className="mt-2 text-sm text-muted">Nouveau mot de passe</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-surface/80 p-6 shadow-card backdrop-blur">
          <ResetForm />
        </div>
      </div>
    </main>
  );
}
