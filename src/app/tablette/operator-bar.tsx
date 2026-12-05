"use client";
import { useEffect, useRef } from "react";
import { LogOut } from "lucide-react";
import { operatorEndAction } from "./actions";

/**
 * Tablette HACCP : bouton « Terminer » (ou « Verrouiller » quand l'appareil est ouvert avec le code de l'établissement)
 * et fermeture automatique après quelques minutes sans toucher l'écran.
 */
export function OperatorBar({ name, establishment, idleMinutes = 3, lockLabel = "Terminer" }: { name: string; establishment: string; idleMinutes?: number; lockLabel?: string }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => form.current?.requestSubmit(), idleMinutes * 60_000); };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    arm();
    return () => { clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, arm)); };
  }, [idleMinutes]);
  return (
    <div className="flex items-center gap-3">
      <div className="hidden min-w-0 text-right sm:block">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="truncate text-[11px] text-muted">HACCP · {establishment}</p>
      </div>
      <form ref={form} action={operatorEndAction}>
        <button type="submit" className="flex h-11 items-center gap-2 rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white touch-manipulation"><LogOut className="h-4 w-4" aria-hidden />{lockLabel}</button>
      </form>
    </div>
  );
}
