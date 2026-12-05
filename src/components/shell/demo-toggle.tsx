"use client";
import { useFormStatus } from "react-dom";
import { MonitorPlay } from "lucide-react";
import { navRow } from "./sidebar";

/** Ligne du menu (sous le logo) : « Démonstration » (ouvre la démo tout reliée) ou « Quitter la démonstration ». Préparation de quelques secondes au premier clic du jour. */
function Inner({ inDemo }: { inDemo: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} data-demo-toggle={inDemo ? "leave" : "enter"}
      title={inDemo ? "Revenir à vos vraies données" : "Voir ALTAIR comme si tous les comptes étaient reliés, avec des données fictives"}
      className={`${navRow(false)} w-full text-left disabled:opacity-60 ${inDemo ? "!text-demo" : ""}`}>
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${inDemo ? "bg-demo/10 text-demo" : "text-muted group-hover:text-fg"}`}><MonitorPlay className="h-4 w-4" aria-hidden /></span>
      <span className="nav-label flex-1 truncate">{pending ? (inDemo ? "Retour…" : "Préparation (environ 20 s)…") : inDemo ? "Quitter la démonstration" : "Démonstration"}</span>
    </button>
  );
}

export function DemoToggle({ inDemo, action }: { inDemo: boolean; action: () => Promise<void> }) {
  return <form action={action}><Inner inDemo={inDemo} /></form>;
}
