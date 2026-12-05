"use client";
import { useEffect, useState } from "react";

/**
 * Pavé numérique à gros boutons (tablette et téléphone, doigts mouillés compris) : de 4 à `max` chiffres,
 * clavier physique accepté. `onSubmit` rend un message d'erreur, ou null quand c'est bon.
 */
export function PinPad({ max = 8, busyLabel = "…", onSubmit }: { max?: number; busyLabel?: string; onSubmit: (pin: string) => Promise<string | null> }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (value: string) => {
    if (value.length < 4 || busy) return;
    setBusy(true); setError(null);
    let message: string | null;
    try { message = await onSubmit(value); } catch { message = "Pas de réseau : réessayez dans un instant."; }
    if (message) { setError(message); setPin(""); setBusy(false); }
  };
  const press = (k: string) => {
    if (busy) return;
    if (k === "⌫") setPin((v) => v.slice(0, -1));
    else if (k === "OK") void submit(pin);
    else setPin((v) => (v.length < max ? v + k : v));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
      else if (e.key === "Enter") press("OK");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div>
      {error && <p role="alert" className="mb-3 rounded-xl bg-danger/12 p-3 text-center text-sm font-medium text-danger">{error}</p>}
      <div className="mb-5 flex h-8 items-center justify-center gap-3" aria-label={`${pin.length} chiffre(s) saisi(s)`} role="status">
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span key={i} className={`h-4 w-4 rounded-full border-2 transition-colors ${i < pin.length ? "border-accent bg-accent" : "border-border-strong bg-transparent"}`} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
          <button key={k} type="button" disabled={busy || (k === "OK" && pin.length < 4)} onClick={() => press(k)} aria-label={k === "⌫" ? "Effacer" : k === "OK" ? "Valider le code" : k}
            className={`h-16 rounded-2xl text-2xl font-semibold touch-manipulation select-none transition active:scale-95 disabled:opacity-40 sm:h-20 ${k === "OK" ? "bg-accent text-white shadow-accent" : "border border-border bg-surface shadow-xs active:bg-surface-2"}`}>
            {k === "OK" && busy ? busyLabel : k}
          </button>
        ))}
      </div>
    </div>
  );
}
