"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { PULSE_GAP_HOURS, PULSE_MIN_VISITS, pulseModuleFor } from "@/lib/feedback/rules";
import { pulseAction, pulseDueAction } from "@/app/(app)/idees/actions";

const KEY = "altair.pulse";
/** Temps passé sur la page avant de poser la question (on demande après usage, pas à l'arrivée). */
const DELAY_MS = 20_000;
type Store = { version: string; visits: Record<string, number>; done: Record<string, true>; lastAsk: number; off?: boolean };

function load(version: string): Store {
  try {
    const s = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Store | null;
    if (s && s.version === version) return { ...s, visits: s.visits ?? {}, done: s.done ?? {} };
    return { version, visits: {}, done: {}, lastAsk: s?.lastAsk ?? 0, off: s?.off };
  } catch { return { version, visits: {}, done: {}, lastAsk: 0 }; }
}
function save(s: Store) { try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage indisponible : on ne redemandera pas */ } }

/**
 * Micro-question discrète après usage : « Cela vous a fait gagner du temps ? ».
 * Posée après PULSE_MIN_VISITS visites d'une même partie et DELAY_MS sur la page ; une fois par partie et par version,
 * au plus une fois toutes les PULSE_GAP_HOURS heures (contrôle aussi côté serveur). « Ne plus demander » coupe tout.
 */
export function PulsePrompt({ version }: { version: string }) {
  const path = usePathname();
  const [ask, setAsk] = useState<{ module: string; label: string; path: string } | null>(null);
  const [step, setStep] = useState<"q" | "non" | "merci">("q");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = useRef(false);
  useEffect(() => { open.current = !!ask; }, [ask]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const moduleCode = pulseModuleFor(path);
    if (!moduleCode || open.current) return;
    const s = load(version);
    if (s.off || s.done[moduleCode]) return;
    s.visits[moduleCode] = (s.visits[moduleCode] ?? 0) + 1;
    save(s);
    if (s.visits[moduleCode] < PULSE_MIN_VISITS || Date.now() - s.lastAsk < PULSE_GAP_HOURS * 36e5) return;
    timer.current = setTimeout(async () => {
      const due = await pulseDueAction(path);
      const now = load(version);
      if (!due) { now.done[moduleCode] = true; save(now); return; }
      now.lastAsk = Date.now(); save(now);
      setStep("q"); setComment(""); setError(null);
      setAsk({ ...due, path });
    }, DELAY_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [path, version]);

  if (!ask) return null;
  const close = (off = false) => {
    const s = load(version);
    s.done[ask.module] = true;
    if (off) s.off = true;
    save(s);
    setAsk(null);
  };
  const send = (answer: "oui" | "non", text?: string) => start(async () => {
    const r = await pulseAction({ pagePath: ask.path, answer, comment: text || null });
    if (r.status === "error" && !/déjà répondu/.test(r.message ?? "")) { setError(r.message); return; }
    setStep("merci");
    const s = load(version); s.done[ask.module] = true; save(s);
    setTimeout(() => setAsk(null), 4000);
  });

  return (
    <div role="dialog" aria-label="Une petite question" className="print:hidden fixed inset-x-3 bottom-[calc(var(--tabbar-h)+0.75rem)] z-30 mx-auto max-w-sm rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-float sm:left-auto sm:right-6 sm:mx-0">
      <button type="button" onClick={() => close()} aria-label="Plus tard" className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-fg"><X className="h-4 w-4" /></button>
      {step === "merci" ? (
        <p className="pr-6 text-sm font-semibold text-fg">Merci, c&apos;est noté ! Vos réponses aident à décider quoi améliorer en premier.</p>
      ) : step === "q" ? (
        <>
          <p className="pr-6 text-sm font-semibold text-fg">« {ask.label} » vous a fait gagner du temps ?</p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={pending} onClick={() => send("oui")} className="h-9 flex-1 rounded-[10px] border border-border bg-surface text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">Oui</button>
            <button type="button" disabled={pending} onClick={() => setStep("non")} className="h-9 flex-1 rounded-[10px] border border-border bg-surface text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">Non</button>
          </div>
          <button type="button" onClick={() => close(true)} className="mt-2 text-xs text-muted hover:text-fg">Ne plus me poser de question</button>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); send("non", comment.trim()); }}>
          <label htmlFor="pulse-comment" className="pr-6 text-sm font-semibold text-fg">Qu&apos;est-ce qui vous a ralenti ?</label>
          <textarea id="pulse-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={3} placeholder="Facultatif, en quelques mots"
            className="mt-2 w-full rounded-[10px] border border-border px-3 py-2 text-sm text-fg" />
          {error && <p className="mt-1 text-xs text-danger">{error}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button type="submit" disabled={pending} className={buttonClass("primary", "sm")}>Envoyer</button>
            <Link href={`/idees/nouvelle?depuis=${encodeURIComponent(ask.path)}`} onClick={() => send("non", comment.trim())} className="text-xs text-accent hover:underline">Proposer une amélioration</Link>
          </div>
        </form>
      )}
    </div>
  );
}
