"use client";
import { useEffect, useRef } from "react";
import { LogOut } from "lucide-react";
import { operatorEndAction } from "./actions";

/** Tablette de service : bouton « Terminer » et fermeture automatique après 3 minutes sans toucher l'écran. */
export function OperatorBar({ name, establishment, label = "Tablette" }: { name: string; establishment: string; label?: string }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => form.current?.requestSubmit(), 3 * 60_000); };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    arm();
    return () => { clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, arm)); };
  }, []);
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 text-right">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="truncate text-[11px] text-muted">{label} · {establishment}</p>
      </div>
      <form ref={form} action={operatorEndAction}>
        <button type="submit" className="flex h-11 items-center gap-2 rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white touch-manipulation"><LogOut className="h-4 w-4" aria-hidden />Terminer</button>
      </form>
    </div>
  );
}
