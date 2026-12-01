"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Clock3, Coffee, Info, Maximize, RefreshCw, UtensilsCrossed, Wifi, WifiOff, X } from "lucide-react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { CLOCK_KIND_LABEL, allowedNext, type ClockKind } from "@/lib/team/clock";
import { KIOSK_STATUS_LABEL, type KioskStatus } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/emargement";
import { kioskBoardAction, kioskOfflineAction, kioskPunchAction } from "../actions";

type Board = { cards: KioskCard[]; late: number; syncedAt: string };
type Queued = { establishmentId: string; employeeId: string; kind: ClockKind; at: string };
type Step = "detail" | "photo" | "signature" | "pin";
type Flow = { card: KioskCard; step: Step; kind: ClockKind | null; photo: string | null; signature: string | null; mealTaken: boolean };
type Result = { tone: "ok" | "error" | "offline"; text: string } | null;

const QUEUE_KEY = "altair-pointeuse-file";
const IDLE_MS = 60_000;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const STATUS_CLASS: Record<KioskStatus, string> = {
  en_retard: "bg-danger/12 text-danger", absent: "bg-danger/12 text-danger", en_cours: "bg-success/12 text-success", en_pause: "bg-warning/12 text-warning",
  termine: "bg-surface-3 text-muted", a_venir: "bg-info/12 text-info", sans_shift: "bg-surface-3 text-muted",
};
const fmtTime = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d);
const plannedText = (c: KioskCard) => c.planned.length ? c.planned.map((p) => `${p.start} - ${p.end}`).join(" et ") : null;
const plannedBreak = (c: KioskCard) => c.planned.reduce((t, p) => t + p.breakMinutes, 0);
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

function readQueue(): Queued[] {
  try { const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeQueue(q: Queued[]) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* stockage indisponible */ }
}

/**
 * Borne « shifts du jour » (v0.175) : à gauche l'heure, qui n'est pas encore arrivé et l'état de la connexion ;
 * à droite un shift par carte (tous / en retard), avec index alphabétique. Toucher sa carte ouvre le détail du shift,
 * puis : photo automatique (3, 2, 1) si la borne la demande, signature au doigt si la borne la demande, code PIN, et c'est pointé.
 */
export function ShiftKiosk({ establishmentId, establishmentName, initial, photo = false, signature = false }: {
  establishmentId: string; establishmentName: string; initial: Board; photo?: boolean; signature?: boolean;
}) {
  const [board, setBoard] = useState<Board>(initial);
  const [tab, setTab] = useState<"all" | "late">("all");
  const [flow, setFlow] = useState<Flow | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [canFull, setCanFull] = useState(false);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    setSyncing(true);
    try { const b = await kioskBoardAction(establishmentId); setBoard({ cards: b.cards, late: b.late, syncedAt: b.syncedAt }); setOnline(true); } catch { setOnline(false); }
    setSyncing(false);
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

  // Une fenêtre laissée ouverte se referme seule : personne ne pointe à la place d'un autre.
  useEffect(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!flow) return;
    idleTimer.current = setTimeout(() => { setFlow(null); setPin(""); }, IDLE_MS);
    return () => { if (idleTimer.current) clearTimeout(idleTimer.current); };
  }, [flow, pin]);

  const done = (r: Result) => {
    setResult(r); setFlow(null); setPin(""); setBusy(false);
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => setResult(null), r?.tone === "error" ? 6000 : 4000);
  };

  const keepOffline = (card: KioskCard, kind: ClockKind) => {
    const q = [...readQueue(), { establishmentId, employeeId: card.employeeId, kind, at: new Date().toISOString() }];
    writeQueue(q);
    setQueued(q.filter((x) => x.establishmentId === establishmentId).length);
    setOnline(false);
    const t = fmtTime(new Date());
    setBoard((b) => ({ ...b, cards: b.cards.map((c) => c.employeeId === card.employeeId ? {
      ...c, next: allowedNext(kind), status: kind === "out" ? "termine" : kind === "break_start" ? "en_pause" : "en_cours",
      clocked: { ...c.clocked, in: kind === "in" && !c.clocked.in ? t : c.clocked.in, out: kind === "out" ? t : c.clocked.out },
    } : c) }));
    done({ tone: "offline", text: `${card.name} : ${CLOCK_KIND_LABEL[kind].toLowerCase()} gardée sur la tablette. Elle partira au retour du réseau et sera validée par le responsable.` });
  };

  /** Étape suivante après le choix de l'action : photo, signature puis code PIN. */
  const nextStep = (from: Step): Step => {
    if (from === "detail" && photo) return "photo";
    if ((from === "detail" || from === "photo") && signature) return "signature";
    return "pin";
  };

  const choose = (kind: ClockKind) => {
    if (!flow) return;
    if (!online) { keepOffline(flow.card, kind); return; }
    setFlow({ ...flow, kind, step: nextStep("detail") });
    setPin("");
  };

  const submit = async () => {
    if (!flow?.kind || pin.length < 4) return;
    setBusy(true);
    const { card, kind } = flow;
    try {
      const r = await kioskPunchAction({ establishmentId, employeeId: card.employeeId, kind, pin, photo: flow.photo, signature: flow.signature, mealTaken: kind === "out" ? flow.mealTaken : null });
      if (r.ok) {
        const hello = kind === "in" ? "Bon service" : kind === "out" ? "Merci et à bientôt" : kind === "break_start" ? "Bonne pause" : "Bon retour";
        done({ tone: "ok", text: `${hello} ${r.firstName} : ${CLOCK_KIND_LABEL[r.kind].toLowerCase()} enregistrée à ${r.time.replace(":", " h ")}.` });
        void refresh();
      } else {
        // Code faux : on reste sur le pavé, la photo et la signature sont gardées.
        setBusy(false); setPin("");
        setResult({ tone: "error", text: r.message });
        if (resultTimer.current) clearTimeout(resultTimer.current);
        resultTimer.current = setTimeout(() => setResult(null), 6000);
      }
    } catch {
      keepOffline(card, kind);
    }
  };

  const press = (k: string) => {
    if (k === "⌫") setPin((v) => v.slice(0, -1));
    else if (k === "OK") void submit();
    else setPin((v) => (v.length < 6 ? v + k : v));
  };

  const planned = board.cards.filter((c) => c.planned.length);
  const others = board.cards.filter((c) => !c.planned.length);
  const shown = tab === "late" ? planned.filter((c) => c.status === "en_retard") : planned;
  const notArrived = planned.filter((c) => c.status === "en_retard");
  const letters = useMemo(() => new Set([...shown, ...(tab === "all" ? others : [])].map((c) => fold(c.name).charAt(0))), [shown, others, tab]);
  const jump = (l: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-letter="${l}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const time = now ? fmtTime(now) : "--:--";
  const date = now ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" }).format(now) : "";
  const syncAgo = now ? Math.max(0, Math.floor((now.getTime() - new Date(board.syncedAt).getTime()) / 60_000)) : 0;

  const renderCard = (c: KioskCard, firstOfLetter: boolean) => (
    <li key={c.employeeId} data-kiosk-card={c.status} data-letter={firstOfLetter ? fold(c.name).charAt(0) : undefined} className="scroll-mt-2">
      <button type="button" onClick={() => { setFlow({ card: c, step: "detail", kind: null, photo: null, signature: null, mealTaken: false }); setPin(""); }}
        className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-left shadow-xs transition hover:border-border-strong active:scale-[0.99] touch-manipulation">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent" aria-hidden>{c.initials}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-fg">{c.name}</span>
          <span className="block text-sm text-muted sm:truncate">
            {plannedText(c) ? `Planifié : ${plannedText(c)} | Pause : ${plannedBreak(c)} min` : `${c.team} · pas de shift prévu`}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>{c.planned.length ? KIOSK_STATUS_LABEL[c.status] : c.status === "en_cours" || c.status === "en_pause" ? KIOSK_STATUS_LABEL[c.status] : "Pointer"}</span>
      </button>
    </li>
  );
  const withLetters = (list: KioskCard[]) => {
    const seen = new Set<string>();
    return list.map((c) => { const l = fold(c.name).charAt(0); const first = !seen.has(l); seen.add(l); return renderCard(c, first); });
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:h-[calc(100dvh-7rem)] lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      {/* Colonne de gauche : heure, consignes, retards, connexion */}
      <aside className="flex min-h-0 min-w-0 flex-col gap-4 rounded-3xl border border-border bg-surface-2/60 p-4">
        <div className="text-center">
          <p className="text-sm font-medium capitalize text-muted">{date}</p>
          <p className="num font-display text-6xl font-bold sm:text-7xl leading-none tracking-[-0.04em] text-fg tabular-nums" aria-live="off">{time}</p>
          <p className="mt-1 truncate text-xs text-muted">{establishmentName}</p>
        </div>
        {photo && (
          <p className="flex items-start gap-2 rounded-2xl border border-info/40 bg-info/8 p-3 text-sm text-fg">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />Vous serez pris en photo pour vérification.
          </p>
        )}
        <section aria-label="Pas encore arrivés" className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-3">
          {notArrived.length ? (
            <ul className="divide-y divide-border">{notArrived.map((c) => (
              <li key={c.employeeId} className="flex items-center gap-3 py-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent" aria-hidden>{c.initials}</span>
                <p className="text-sm text-fg"><span className="font-semibold">{c.name}</span> n&apos;a pas enregistré son arrivée</p>
              </li>
            ))}</ul>
          ) : <p className="p-2 text-sm text-muted">Tout le monde attendu est arrivé.</p>}
        </section>
        <div className="flex items-center gap-2">
          <div role="status" className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border p-3 ${online && !queued ? "border-border bg-surface" : "border-warning/40 bg-warning/8"}`}>
            {online ? <Wifi className="h-5 w-5 shrink-0 text-success" aria-hidden /> : <WifiOff className="h-5 w-5 shrink-0 text-warning" aria-hidden />}
            <span className="min-w-0 text-sm">
              <span className="block font-semibold">{online ? "Vous êtes en ligne" : "Hors ligne"}</span>
              <span className="block text-xs text-muted">{queued ? `${queued} pointage(s) en attente d'envoi` : `Dernière synchronisation ${syncAgo < 1 ? "à l'instant" : `il y a ${syncAgo} minute${syncAgo > 1 ? "s" : ""}`}`}</span>
            </span>
          </div>
          <button type="button" onClick={() => { void flush(); void refresh(); }} aria-label="Actualiser" className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2">
            <RefreshCw className={`h-5 w-5 ${syncing ? "animate-spin" : ""}`} aria-hidden />
          </button>
          {canFull && <button type="button" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)} aria-label="Plein écran" className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2">
            <Maximize className="h-5 w-5" aria-hidden />
          </button>}
        </div>
      </aside>

      {/* Colonne de droite : les shifts du jour */}
      <section className="relative flex min-h-0 min-w-0 flex-col rounded-3xl border border-border bg-surface-2/60 p-3 sm:p-4 sm:pr-9" aria-label="Shifts du jour">
        <div role="tablist" aria-label="Filtrer les shifts" className="mb-4 inline-flex self-start rounded-full bg-surface-3 p-1">
          {([["all", `Tous les shifts`], ["late", `En retard (${board.late})`]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`h-10 rounded-full px-5 text-sm font-semibold touch-manipulation ${tab === k ? "bg-surface text-fg shadow-xs" : "text-muted"}`}>{l}</button>
          ))}
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
          {!shown.length && !(tab === "all" && others.length) ? (
            <p className="rounded-2xl border border-dashed border-border-strong bg-surface/60 p-6 text-center text-muted">
              {tab === "late" ? "Personne n'est en retard." : "Aucun shift prévu aujourd'hui dans le planning."}
            </p>
          ) : (
            <>
              <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">{withLetters(shown)}</ul>
              {tab === "all" && others.length > 0 && (
                <>
                  <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted">Autres salariés (sans shift prévu aujourd&apos;hui)</h2>
                  <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">{withLetters(others)}</ul>
                </>
              )}
            </>
          )}
        </div>
        <nav aria-label="Index alphabétique" className="absolute inset-y-4 right-1.5 hidden flex-col sm:flex items-center justify-between">
          {LETTERS.map((l) => (
            <button key={l} type="button" disabled={!letters.has(l)} onClick={() => jump(l)} className="w-6 text-[11px] font-semibold leading-none text-fg disabled:text-muted/50">{l}</button>
          ))}
        </nav>
      </section>

      {result && (
        <div role={result.tone === "error" ? "alert" : "status"} className={`fixed inset-x-4 top-4 z-[60] mx-auto max-w-2xl rounded-2xl p-5 text-center text-lg font-semibold shadow-card ${result.tone === "ok" ? "bg-success text-white" : result.tone === "offline" ? "bg-warning text-white" : "bg-danger text-white"}`}>
          {result.text}
        </div>
      )}

      {flow && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[#070a18]/45 p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="kiosk-dialog-title">
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-3xl bg-surface p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="kiosk-dialog-title" className="font-display text-2xl font-bold tracking-[-0.02em]">
                {flow.step === "detail" ? "Détails du shift" : flow.step === "photo" ? "Contrôle de photo" : flow.step === "signature" ? "Signature" : "Votre code"}
              </h2>
              <button type="button" onClick={() => { setFlow(null); setPin(""); }} aria-label="Fermer" className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2"><X className="h-6 w-6" aria-hidden /></button>
            </div>
            {flow.step === "detail" && <Detail flow={flow} now={now} onMeal={(v) => setFlow({ ...flow, mealTaken: v })} onChoose={choose} />}
            {flow.step === "photo" && <PhotoStep onDone={(img) => setFlow({ ...flow, photo: img, step: nextStep("photo") })} />}
            {flow.step === "signature" && <SignatureStep onDone={(img) => setFlow({ ...flow, signature: img, step: "pin" })} />}
            {flow.step === "pin" && (
              <div className="mx-auto max-w-sm">
                <p className="text-center text-lg font-semibold">{flow.card.name}</p>
                <p className="mb-3 text-center text-sm text-muted">{flow.kind ? CLOCK_KIND_LABEL[flow.kind] : ""} : tapez votre code personnel</p>
                <p className="mb-4 text-center font-mono text-3xl tracking-[0.5em]" aria-label={`${pin.length} chiffre(s) saisi(s)`}>{pin.replace(/./g, "•") || " "}</p>
                <div className="grid grid-cols-3 gap-3">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
                    <button key={k} type="button" disabled={busy || (k === "OK" && pin.length < 4)} onClick={() => press(k)}
                      aria-label={k === "⌫" ? "Effacer" : k === "OK" ? "Valider le code" : k}
                      className={`h-16 rounded-xl text-2xl font-semibold touch-manipulation disabled:opacity-40 ${k === "OK" ? "bg-accent text-white shadow-accent hover:bg-accent-strong" : "border border-border bg-surface-2 text-fg hover:border-border-strong"}`}>
                      {k === "OK" && busy ? "…" : k}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({ flow, now, onMeal, onChoose }: { flow: Flow; now: Date | null; onMeal: (v: boolean) => void; onChoose: (k: ClockKind) => void }) {
  const c = flow.card;
  const pt = plannedText(c);
  const row = "flex items-start gap-3 py-3";
  return (
    <div>
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent-soft text-lg font-bold text-accent" aria-hidden>{c.initials}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{c.name}</p>
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>{KIOSK_STATUS_LABEL[c.status]}</span>
        </div>
        <p className="num font-display text-3xl font-bold tabular-nums">{now ? fmtTime(now) : ""}</p>
      </div>
      <div className="divide-y divide-border rounded-2xl border border-border px-4">
        <div className={row}><Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div><p className="text-xs text-muted">Horaire</p><p className="font-medium">{pt ? `Planifié : ${pt}` : "Pas de shift prévu aujourd'hui"}</p>
            {(c.clocked.in || c.clocked.out) && <p className="text-sm text-muted">Émargé : {c.clocked.in ?? "?"} - {c.clocked.out ?? ""}</p>}</div></div>
        <div className={row}><UtensilsCrossed className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div className="flex-1"><p className="text-xs text-muted">Repas</p>
            <p className="font-medium">Avantage en nature{c.mealTaken ? " (pris)" : ""}</p>
            {c.next.includes("out") && (
              <label className="mt-2 flex items-center gap-3 rounded-xl border border-border p-3 text-sm touch-manipulation">
                <input type="checkbox" checked={flow.mealTaken} onChange={(e) => onMeal(e.target.checked)} className="h-6 w-6 accent-[var(--accent)]" />
                J&apos;ai pris mon repas sur place
              </label>
            )}</div></div>
        <div className={row}><Coffee className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div><p className="text-xs text-muted">Pauses</p><p className="font-medium">Planifié : {plannedBreak(c)} min</p>
            {c.clocked.breakMinutes !== null && <p className="text-sm text-muted">Émargé : {c.clocked.breakMinutes} min</p>}</div></div>
      </div>
      {!c.hasPin ? (
        <p className="mt-4 rounded-2xl bg-warning/12 p-4 text-center text-sm font-medium text-warning">Pas encore de code personnel : demandez-le à votre responsable.</p>
      ) : (
        <div className="mt-4 grid gap-3">
          {c.next.includes("in") && <button type="button" onClick={() => onChoose("in")} className="h-16 rounded-2xl bg-success text-lg font-semibold text-white touch-manipulation">Commencer mon shift</button>}
          {c.next.includes("break_start") && <button type="button" onClick={() => onChoose("break_start")} className="h-14 rounded-2xl border border-border bg-surface-2 text-base font-semibold text-fg touch-manipulation">Commencer ma pause</button>}
          {c.next.includes("break_end") && <button type="button" onClick={() => onChoose("break_end")} className="h-14 rounded-2xl bg-accent text-base font-semibold text-white touch-manipulation">Reprendre après la pause</button>}
          {c.next.includes("out") && <button type="button" onClick={() => onChoose("out")} className="h-16 rounded-2xl bg-danger text-lg font-semibold text-white touch-manipulation">Terminer mon shift</button>}
        </div>
      )}
    </div>
  );
}

/** Photo automatique : compte à rebours 3, 2, 1 puis prise de vue (caméra frontale, JPEG 320 px). Sans caméra, on continue sans photo. */
function PhotoStep({ onDone }: { onDone: (jpegBase64: string | null) => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const finished = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  // Fonction stable : l'horloge de la borne redessine chaque seconde sans relancer le compte à rebours.
  const finish = useCallback((v: string | null) => { if (!finished.current) { finished.current = true; done.current(v); } }, []);

  useEffect(() => {
    let stream: MediaStream | null = null, alive = true;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      .then((m) => {
        if (!alive) { m.getTracks().forEach((t) => t.stop()); return; }
        stream = m;
        if (video.current) { video.current.srcObject = m; void video.current.play().catch(() => undefined); }
        setCount(3);
      })
      .catch(() => setFailed(true));
    if (!navigator.mediaDevices) setFailed(true);
    return () => { alive = false; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  useEffect(() => {
    if (failed) { const t = setTimeout(() => finish(null), 1800); return () => clearTimeout(t); }
    if (count === null) return;
    if (count > 0) { const t = setTimeout(() => setCount(count - 1), 1000); return () => clearTimeout(t); }
    const v = video.current;
    let out: string | null = null;
    if (v && v.videoWidth) {
      const c = document.createElement("canvas");
      const w = 320, h = Math.round((v.videoHeight / v.videoWidth) * w);
      c.width = w; c.height = h;
      c.getContext("2d")?.drawImage(v, 0, 0, w, h);
      const url = c.toDataURL("image/jpeg", 0.7);
      out = url.startsWith("data:image/jpeg;base64,") ? url.slice("data:image/jpeg;base64,".length) : null;
    }
    finish(out);
  }, [count, failed, finish]);

  return (
    <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
      <div className="relative overflow-hidden rounded-2xl bg-[#070a18]">
        <video ref={video} muted playsInline className={`aspect-[4/3] w-full -scale-x-100 object-cover ${failed ? "hidden" : ""}`} aria-label="Aperçu de la caméra" />
        {failed && <div className="grid aspect-[4/3] place-items-center p-6 text-center text-sm text-white/80"><Camera className="mb-2 h-8 w-8" aria-hidden />Caméra indisponible : le pointage continue sans photo.</div>}
      </div>
      <div className="flex justify-center gap-3 sm:flex-col" aria-live="polite">
        {[3, 2, 1].map((n) => <span key={n} className={`num font-display text-5xl font-bold ${count === n ? "text-fg" : "text-muted/40"}`}>{n}</span>)}
        <Camera className={`h-10 w-10 ${count === 0 ? "text-fg" : "text-muted/40"}`} aria-hidden />
      </div>
    </div>
  );
}

function SignatureStep({ onDone }: { onDone: (pngBase64: string | null) => void }) {
  const [value, setValue] = useState("");
  return (
    <div>
      <SignaturePad name="signature" label="Signez dans le cadre" onChange={setValue} canvasClassName="h-56" />
      <button type="button" disabled={!value} onClick={() => onDone(value.startsWith("data:image/png;base64,") ? value.slice("data:image/png;base64,".length) : null)}
        className="mt-4 h-14 w-full rounded-2xl bg-accent text-lg font-semibold text-white shadow-accent disabled:opacity-40 touch-manipulation">Signer</button>
    </div>
  );
}
