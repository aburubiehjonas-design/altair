"use client";
import { useState } from "react";

/** Lien à copier en un geste. */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()}
        className="h-10 min-w-0 flex-1 rounded-[10px] border border-border bg-surface-2/50 px-3 font-mono text-xs" />
      <button type="button" className="h-10 shrink-0 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2"
        onClick={() => { void navigator.clipboard?.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>
        {done ? "Copié" : "Copier"}
      </button>
    </div>
  );
}
