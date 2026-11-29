import type { ReactNode } from "react";
import { AltairMark } from "@/components/brand/logo";

/** Cadre commun des pages d'inscription (même présentation que la connexion). */
export function AuthShell({ subtitle, children, wide }: { subtitle: string; children: ReactNode; wide?: boolean }) {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(47_123_255/0.18),transparent_60%)]" />
      <div className={`relative w-full ${wide ? "max-w-lg" : "max-w-sm"}`}>
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-16 w-16" />
          <p className="mt-4 text-xl font-semibold tracking-[0.4em] text-fg">ALTAIR</p>
          <h1 className="mt-2 text-sm text-muted">{subtitle}</h1>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur">{children}</div>
      </div>
    </main>
  );
}
