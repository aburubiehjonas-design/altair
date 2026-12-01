"use client";
import { useFormStatus } from "react-dom";
import { MonitorPlay } from "lucide-react";

/** Bouton du bandeau : « Démonstration » (ouvre la démo tout reliée) ou « Quitter la démonstration ». Préparation de quelques secondes au premier clic du jour. */
function Inner({ inDemo }: { inDemo: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} data-demo-toggle={inDemo ? "leave" : "enter"}
      title={inDemo ? "Revenir à vos vraies données" : "Voir ALTAIR comme si tous les comptes étaient reliés, avec des données fictives"}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold disabled:opacity-60 ${inDemo ? "border-demo/30 bg-demo/10 text-demo hover:bg-demo/20" : "border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:text-fg"}`}>
      <MonitorPlay className="h-4 w-4" aria-hidden />
      <span className="hidden lg:inline">{pending ? (inDemo ? "Retour…" : "Préparation de la démonstration (environ 20 s)…") : inDemo ? "Quitter la démonstration" : "Démonstration"}</span>
    </button>
  );
}

export function DemoToggle({ inDemo, action }: { inDemo: boolean; action: () => Promise<void> }) {
  return <form action={action}><Inner inDemo={inDemo} /></form>;
}
