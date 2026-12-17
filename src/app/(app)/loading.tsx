import { AltairMark } from "@/components/brand/logo";

/** Page qui tarde à s'afficher : le logo ALTAIR et une barre de progression (n'apparaît qu'après un court instant). */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="loading-delay grid min-h-[55vh] place-items-center">
      <div className="flex flex-col items-center gap-5">
        <AltairMark className="logo-breathe h-16 w-16 drop-shadow-[0_10px_24px_rgb(12_57_116/0.25)]" title="" />
        <div className="h-1 w-40 overflow-hidden rounded-full bg-surface-3">
          <div className="loading-bar h-full w-2/5 rounded-full bg-accent" />
        </div>
        <p className="font-display text-sm font-medium text-muted">Chargement…</p>
      </div>
    </div>
  );
}
