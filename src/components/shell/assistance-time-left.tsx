"use client";
import { useEffect, useState } from "react";
import { assistanceTimeLeft } from "@/lib/platform/assistance";

/** Temps restant de la session d'assistance (audit admin AD-13), recalculé chaque minute. */
export function AssistanceTimeLeft({ expiresAt }: { expiresAt: string }) {
  const end = new Date(expiresAt);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(new Date()), 0);
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  // Rien au premier rendu serveur : l'heure du navigateur seule fait foi (évite un écart d'hydratation).
  if (!now) return null;
  const left = assistanceTimeLeft(end, now);
  return (
    <span
      data-assistance-left
      className={left.soon ? "rounded-full bg-white px-2 py-0.5 font-semibold text-danger" : "whitespace-nowrap"}
    >
      {left.label}
    </span>
  );
}
