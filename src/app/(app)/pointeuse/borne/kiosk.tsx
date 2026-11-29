"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize, WifiOff } from "lucide-react";
import { CLOCK_KIND_LABEL, CLOCK_STATE_LABEL, allowedNext, stateAfter, type ClockKind, type ClockState } from "@/lib/team/clock";
import { kioskOfflineAction, kioskPunchAction, kioskRosterAction } from "../actions";

type Person = { id: string; label: string; team: string; state: ClockState; next: ClockKind[]; since: string | null; plannedAt: string | null };
type Queued = { establishmentId: string; employeeId: string; kind: ClockKind; at: string };
type Step = { p: Person; kind: ClockKind | null } | null;
type Result = { tone: "ok" | "error" | "offline"; text: string } | null;

const QUEUE_KEY = "altair-pointeuse-file";
const STATE_CLASS: Record<ClockState, string> = {
  absent: "border-border bg-surface",
  present: "border-success/50 bg-success/10",
  pause: "border-warning/50 bg-warning/10",
  parti: "border-border bg-surface-2 text-muted",
};
const KIND_CLASS: Record<ClockKind, string> = { in: "bg-success text-white", out: "bg-danger text-white", break_start: "bg-warning text-white", break_end: "bg-accent text-white" };

function readQueue(): Queued[] {
  try { const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeQueue(q: Queued[]) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* stockage indisponible */ }
}

/** Borne de pointage : écran tactile partagé, gros boutons, code PIN, file d'attente hors ligne. */
export function Kiosk({ establishmentId, establishmentName, initial }: { establishmentId: string; establishmentName: string; initial: Person[] }) {
  const [people, setPeople] = useState(initial);
  const [step, setStep] = useState<Step>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [queued, setQueued] = useState(0);
  const [online, setOnline] = useState(true);
  const [canFull, setCanFull] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try { const r = await kioskRosterAction(establishmentId); setPeople(r.people); setOnline(true); } catch { setOnline(false); }
  }, [establishmentId]);

  const flush = useCallback(async () => {
    const q = readQueue().filter((x) => x.establishmentId === establishmentId);
    if (!q.length) { setQueued(0); return; }
    try {
      await kioskOfflineAction(q);
      writeQueue(readQueue().filter((x) => x.establishmentId !== establishmentId));
      setQueued(0); setOnline(true);
      void refresh();
    } catch { setOnline(false); setQueued(q.length); }
  }, [establishmentId, refresh]);

  useEffect(() => {
    setNow(new Date());
    setQueued(readQueue().filter((x) => x.establishmentId === establishmentId).length);
    setOnline(navigator.onLine);
    setCanFull(!!document.fullscreenEnabled);
    const tick = setInterval(() => setNow(new Date()), 1000);
    const poll = setInterval(() => { void flush(); void refresh(); }, 60_000);
    const on = () => { setOnline(true); void flush(); };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    void flush();
    return () => { clearInterval(tick); clearInterval(poll); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [establishmentId, flush, refresh]);

  const done = (r: Result) => {
    setResult(r); setStep(null); setPin(""); setBusy(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(null), r?.tone === "error" ? 5000 : 3500);
  };

  const keepOffline = (p: Person, kind: ClockKind) => {
    const q = [...readQueue(), { establishmentId, employeeId: p.id, kind, at: new Date().toISOString() }];
    writeQueue(q);
    setQueued(q.filter((x) => x.establishmentId === establishmentId).length);
    setOnline(false);
    const t = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date());
    setPeople((list) => list.map((x) => (x.id === p.id ? { ...x, state: stateAfter(kind), next: allowedNext(kind), since: t } : x)));
    done({ tone: "offline", text: `${p.label} : ${CLOCK_KIND_LABEL[kind].toLowerCase()} gardée sur la tablette. Elle sera envoyée au retour du réseau et validée par le responsable.` });
  };

  const choose = (p: Person, kind: ClockKind) => {
    if (!online) { keepOffline(p, kind); return; }
    setStep({ p, kind }); setPin("");
  };

  const submit = async () => {
    if (!step?.kind || pin.length < 4) return;
    setBusy(true);
    const { p, kind } = step;
    try {
      const r = await kioskPunchAction({ establishmentId, employeeId: p.id, kind, pin });
      if (r.ok) {
        done({ tone: "ok", text: `${kind === "out" ? "Au revoir" : kind === "in" ? "Bonjour" : "C'est noté"} ${r.firstName} : ${CLOCK_KIND_LABEL[r.kind].toLowerCase()} à ${r.time.replace(":", " h ")}.` });
        void refresh();
      } else done({ tone: "error", text: r.message });
    } catch {
      keepOffline(p, kind);
    }
  };

  const press = (k: string) => {
    if (k === "⌫") setPin((v) => v.slice(0, -1));
    else if (k === "OK") void submit();
    else setPin((v) => (v.length < 6 ? v + k : v));
  };

  const time = now ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(now) : "--:--";
  const date = now ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" }).format(now) : "";
  const teams = [...new Set(people.map((p) => p.team))];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface p-4">
        <div>
          <p className="font-mono text-4xl font-semibold tabular-nums" aria-live="off">{time}</p>
          <p className="text-sm capitalize text-muted">{date} · {establishmentName}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {(!online || queued > 0) && (
            <span role="status" className="flex items-center gap-1.5 rounded-full border border-warning/50 bg-warning/10 px-3 py-1 text-xs font-medium text-warning">
              <WifiOff className="h-3.5 w-3.5" aria-hidden />{!online ? "Hors ligne" : "Envoi en attente"}{queued ? ` · ${queued} pointage(s) gardé(s)` : ""}
            </span>
          )}
          {canFull && <button type="button" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)} className="flex h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:border-accent">
            <Maximize className="h-4 w-4" aria-hidden />Plein écran
          </button>}
        </div>
      </div>

      {result && (
        <div role={result.tone === "error" ? "alert" : "status"} className={`rounded-2xl p-6 text-center text-xl font-semibold ${result.tone === "ok" ? "bg-success/15 text-success" : result.tone === "offline" ? "bg-warning/15 text-warning" : "bg-danger/15 text-danger"}`}>
          {result.text}
        </div>
      )}

      {step ? (
        <div className="mx-auto max-w-sm rounded-2xl border border-border bg-surface p-5">
          <p className="text-center text-lg font-semibold">{step.p.label}</p>
          <p className="mb-4 text-center text-sm text-muted">{step.kind ? CLOCK_KIND_LABEL[step.kind] : ""} : tapez votre code</p>
          <p className="mb-4 text-center font-mono text-3xl tracking-[0.5em]" aria-label={`${pin.length} chiffre(s) saisi(s)`}>{pin.replace(/./g, "•") || " "}</p>
          <div className="grid grid-cols-3 gap-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
              <button key={k} type="button" disabled={busy || (k === "OK" && pin.length < 4)} onClick={() => press(k)}
                aria-label={k === "⌫" ? "Effacer" : k === "OK" ? "Valider le code" : k}
                className={`h-16 rounded-xl text-2xl font-semibold touch-manipulation disabled:opacity-40 ${k === "OK" ? "bg-accent text-white" : "border border-border bg-surface-2"}`}>
                {k === "OK" && busy ? "…" : k}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => { setStep(null); setPin(""); }} className="mt-4 w-full rounded-lg py-2 text-sm text-muted hover:text-fg">Annuler</button>
        </div>
      ) : !people.length ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-center text-muted">Aucun salarié n&apos;a encore de code PIN. Le responsable les crée dans « Codes PIN ».</p>
      ) : (
        teams.map((t) => (
          <section key={t} aria-label={t}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{t}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {people.filter((p) => p.team === t).map((p) => (
                <li key={p.id} className={`rounded-2xl border p-4 ${STATE_CLASS[p.state]}`}>
                  <p className="text-lg font-semibold">{p.label}</p>
                  <p className="mb-3 text-xs text-muted">{CLOCK_STATE_LABEL[p.state]}{p.since ? ` depuis ${p.since.replace(":", " h ")}` : p.plannedAt ? ` · prévu à ${p.plannedAt.replace(":", " h ")}` : ""}</p>
                  <div className="flex flex-wrap gap-2">
                    {p.next.map((k) => (
                      <button key={k} type="button" onClick={() => choose(p, k)} className={`h-14 flex-1 rounded-xl px-3 text-base font-semibold touch-manipulation ${KIND_CLASS[k]}`}>
                        {CLOCK_KIND_LABEL[k]}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
