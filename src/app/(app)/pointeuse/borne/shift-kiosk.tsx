"use client";
import { sansAccent } from "@/lib/format/sans-accent";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { useClientValue, useNowSecond } from "@/lib/react/use-client-value";
import { Camera, Clock3, Coffee, Info, Maximize, RefreshCw, UtensilsCrossed, Wifi, WifiOff, X } from "lucide-react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { CLOCK_KIND_LABEL, SERVICE_DAY_CUTOFF_HOUR, allowedNext, type ClockKind } from "@/lib/team/clock";
import { KIOSK_STATUS_LABEL, kioskEveLabel, type KioskStatus } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/team/emargement";
import { kioskBoardAction, kioskOfflineAction, kioskPhotoNeededAction, kioskPunchAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";
import { avecDelai } from "@/lib/web/coupure-reseau";

type PhotoMode = "jamais" | "hasard" | "toujours";
type Board = { cards: KioskCard[]; late: number; syncedAt: string; photoMode: PhotoMode };
/** Part des pointages photographiés en mode « hasard » (même valeur que PHOTO_RANDOM_SHARE côté serveur). */
const RANDOM_SHARE = 0.2;
/** Pointage gardé hors ligne, avec la signature dessinée (RH-06, v0.542) pour ne pas la perdre. */
type Queued = {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
  at: string;
  signature?: string;
  mealTaken?: boolean;
};
type Step = "detail" | "photo" | "signature";
type Flow = {
  card: KioskCard;
  step: Step;
  kind: ClockKind | null;
  photo: string | null;
  signature: string | null;
  mealTaken: boolean;
};
type Result = { tone: "ok" | "error" | "offline"; text: string } | null;

const QUEUE_KEY = "altair-pointeuse-file";
const IDLE_MS = 60_000;
/** Au-delà, le réseau est tenu pour coupé : le pointage est gardé sur la tablette, le suivant n'attend pas. */
const PUNCH_WAIT_MS = 12_000;
const BOARD_WAIT_MS = 20_000;
const DRAW_WAIT_MS = 4_000;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const STATUS_CLASS: Record<KioskStatus, string> = {
  en_retard: "bg-danger/12 text-danger",
  absent: "bg-danger/12 text-danger",
  en_cours: "bg-success/12 text-success",
  en_pause: "bg-warning/12 text-warning",
  termine: "bg-surface-3 text-muted",
  a_venir: "bg-info/12 text-info",
  sans_shift: "bg-surface-3 text-muted",
};
const fmtTime = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d);
const plannedText = (c: KioskCard) =>
  c.planned.length ? c.planned.map((p) => `${p.start} - ${p.end}`).join(" et ") : null;
const plannedBreak = (c: KioskCard) => c.planned.reduce((t, p) => t + p.breakMinutes, 0);
const fold = (s: string) => sansAccent(s).toUpperCase();

function readQueue(): Queued[] {
  try {
    const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
/** true si la file est bien gardée sur la tablette (audit ChatGPT PEO-01 : jamais « gardé » quand le stockage échoue). */
function writeQueue(q: Queued[]): boolean {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    return true;
  } catch {
    // Mémoire de la tablette pleine : le pointage passe avant les signatures (jamais de pointage perdu).
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.map(({ signature: _s, ...rest }) => rest)));
      return true;
    } catch {
      return false;
    }
  }
}
const sameQueued = (a: Queued, b: Queued) =>
  a.establishmentId === b.establishmentId && a.employeeId === b.employeeId && a.kind === b.kind && a.at === b.at;

/**
 * Borne « shifts du jour » (v0.176) : à gauche l'heure, qui n'est pas encore arrivé et l'état de la connexion ;
 * à droite un shift par carte (tous / en retard), avec index alphabétique. Toucher sa carte ouvre le détail du shift,
 * puis : photo automatique (3, 2, 1) selon le réglage de l'établissement (jamais, au hasard ou à chaque pointage, v0.412)
 * et signature au doigt, et c'est pointé (pas de code, v0.176).
 */
export function ShiftKiosk({
  establishmentId,
  establishmentName,
  initial,
}: {
  establishmentId: string;
  establishmentName: string;
  initial: Board;
}) {
  const [board, setBoard] = useState<Board>(initial);
  const [tab, setTab] = useState<"all" | "late">("all");
  const [flow, setFlow] = useState<Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const nowMs = useNowSecond();
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);
  const onlineAtStart = useClientValue(() => navigator.onLine, true);
  const queuedAtStart = useClientValue(
    () => readQueue().filter((x) => x.establishmentId === establishmentId).length,
    0,
  );
  const [onlineState, setOnline] = useState<boolean | null>(null);
  const online = onlineState ?? onlineAtStart;
  const [queuedState, setQueued] = useState<number | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const queued = queuedState ?? queuedAtStart;
  const [syncing, setSyncing] = useState(false);
  const canFull = useClientValue(() => !!document.fullscreenEnabled, false);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const flushing = useRef(false);

  const refresh = useCallback(async () => {
    setSyncing(true);
    try {
      const b = await avecDelai(kioskBoardAction(establishmentId), BOARD_WAIT_MS);
      setBoard({ cards: b.cards, late: b.late, syncedAt: b.syncedAt, photoMode: b.photoMode });
      setOnline(true);
    } catch {
      setOnline(false);
    }
    setSyncing(false);
  }, [establishmentId]);

  const flush = useCallback(async () => {
    const q = readQueue().filter((x) => x.establishmentId === establishmentId);
    if (!q.length) {
      setQueued(0);
      return;
    }
    // Minuterie, retour du réseau et bouton « Actualiser » peuvent tomber ensemble : un seul envoi à la fois.
    if (flushing.current) return;
    flushing.current = true;
    try {
      // PEO-01 (v0.563) : par paquets de 200, et seuls les pointages envoyés quittent la tablette.
      const batch = q.slice(0, 200);
      const r = await kioskOfflineAction(batch);
      const settled = batch.filter((_, i) => !r.retry.includes(i));
      const left = readQueue().filter((x) => !settled.some((b) => sameQueued(b, x)));
      writeQueue(left);
      setQueued(left.filter((x) => x.establishmentId === establishmentId).length);
      setOnline(true);
      if (r.rejected.length)
        setRejected(
          `${pluriel(r.rejected.length, "pointage hors ligne refusé", "pointages hors ligne refusés")} par ALTAIR (${r.rejected[0]}) : le responsable le saisit à la main.`,
        );
      void refresh();
    } catch {
      setOnline(false);
      setQueued(q.length);
    } finally {
      flushing.current = false;
    }
  }, [establishmentId, refresh]);

  useEffect(() => {
    const poll = setInterval(() => {
      void flush();
      void refresh();
    }, 60_000);
    const on = () => {
      setOnline(true);
      void flush();
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- envoi des pointages gardés hors ligne dès l'ouverture (système externe : réseau)
    void flush();
    return () => {
      clearInterval(poll);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [establishmentId, flush, refresh]);

  // Une fenêtre laissée ouverte se referme seule : personne ne pointe à la place d'un autre.
  useEffect(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!flow) return;
    idleTimer.current = setTimeout(() => setFlow(null), IDLE_MS);
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [flow]);

  const done = (r: Result) => {
    setResult(r);
    setFlow(null);
    setBusy(false);
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => setResult(null), r?.tone === "error" ? 6000 : 4000);
  };

  /** `at` : heure du geste, pas celle où l'on constate la coupure. */
  const keepOffline = (card: KioskCard, kind: ClockKind, at: Date, signature?: string, mealTaken?: boolean) => {
    const q = [
      ...readQueue(),
      { establishmentId, employeeId: card.employeeId, kind, at: at.toISOString(), signature, mealTaken },
    ];
    const kept = writeQueue(q);
    setQueued(q.filter((x) => x.establishmentId === establishmentId).length);
    setOnline(false);
    if (!kept) {
      done({
        tone: "error",
        text: `${card.name} : pas de réseau et la tablette n'a pas pu garder le pointage. Prévenez votre responsable, qui le saisira.`,
      });
      return;
    }
    const t = fmtTime(at);
    setBoard((b) => ({
      ...b,
      cards: b.cards.map((c) =>
        c.employeeId === card.employeeId
          ? {
              ...c,
              next: allowedNext(kind),
              status: kind === "out" ? "termine" : kind === "break_start" ? "en_pause" : "en_cours",
              clocked: {
                ...c.clocked,
                in: kind === "in" && !c.clocked.in ? t : c.clocked.in,
                out: kind === "out" ? t : c.clocked.out,
              },
            }
          : c,
      ),
    }));
    done({
      tone: "offline",
      text: `${card.name} : ${CLOCK_KIND_LABEL[kind].toLowerCase()} gardée sur la tablette. Elle partira au retour du réseau et sera validée par le responsable.`,
    });
  };

  const choose = (kind: ClockKind) => {
    if (!flow) return;
    // Hors ligne : la signature est demandée et gardée avec le pointage (RH-06) ; pas de photo.
    if (!online) {
      setFlow({ ...flow, kind, step: "signature" });
      return;
    }
    // Photo selon le réglage : jamais, environ 1 pointage sur 5, ou à chaque fois (audit RH-002, CNIL).
    if (board.photoMode !== "hasard") {
      setFlow({ ...flow, kind, step: board.photoMode === "toujours" ? "photo" : "signature" });
      return;
    }
    // A-28 (v0.560) : le tirage au sort est fait par le serveur ; la tablette ne tire elle-même qu'en cas d'erreur.
    setBusy(true);
    void avecDelai(kioskPhotoNeededAction({ establishmentId, employeeId: flow.card.employeeId, kind }), DRAW_WAIT_MS)
      .catch(logged("shift-kiosk", null))
      .then((drawn) => {
        const photo = drawn ?? Math.random() < RANDOM_SHARE;
        setFlow((f) => (f ? { ...f, kind, step: photo ? "photo" : "signature" } : f));
      })
      .finally(() => setBusy(false));
  };

  /** Pas de code : la signature (et la photo quand elle est demandée) valide le pointage. */
  const submit = async (signature: string) => {
    if (!flow?.kind) return;
    setBusy(true);
    const { card, kind } = flow;
    const at = new Date();
    if (!online) {
      keepOffline(card, kind, at, signature, kind === "out" ? flow.mealTaken : undefined);
      return;
    }
    try {
      const r = await avecDelai(
        kioskPunchAction({
          establishmentId,
          employeeId: card.employeeId,
          kind,
          photo: flow.photo,
          signature,
          mealTaken: kind === "out" ? flow.mealTaken : null,
        }),
        PUNCH_WAIT_MS,
      );
      if (r.ok) {
        const hello =
          kind === "in"
            ? "Bon service"
            : kind === "out"
              ? "Merci et à bientôt"
              : kind === "break_start"
                ? "Bonne pause"
                : "Bon retour";
        done({
          tone: "ok",
          text: `${hello} ${r.firstName} : ${CLOCK_KIND_LABEL[r.kind].toLowerCase()} ${r.kind === "in" || r.kind === "break_end" ? "enregistrée" : "enregistré"} à ${r.time.replace(":", " h ")}.`,
        });
        void refresh();
      } else {
        done({ tone: "error", text: r.message });
      }
    } catch {
      keepOffline(card, kind, at, signature, kind === "out" ? flow.mealTaken : undefined);
    }
  };

  const planned = board.cards.filter((c) => c.planned.length);
  const others = board.cards.filter((c) => !c.planned.length);
  // RHP-03 (v0.596) + AP-12 : « Pas venu » (shift passé sans pointage, même avec un shift plus tard) compte avec les retards.
  const missing = (c: { status: string; missed?: string | null }) =>
    c.status === "en_retard" || c.status === "absent" || (!!c.missed && c.status === "a_venir");
  const shown = tab === "late" ? planned.filter(missing) : planned;
  const notArrived = planned.filter(missing);
  const letters = new Set([...shown, ...(tab === "all" ? others : [])].map((c) => fold(c.name).charAt(0)));
  const jump = (l: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-letter="${l}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const time = now ? fmtTime(now) : "--:--";
  const date = now
    ? new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(now)
    : "";
  const eve = now ? kioskEveLabel(now) : null;
  const syncAgo = now ? Math.max(0, Math.floor((now.getTime() - new Date(board.syncedAt).getTime()) / 60_000)) : 0;

  const renderCard = (c: KioskCard, firstOfLetter: boolean) => (
    <li
      key={c.employeeId}
      data-kiosk-card={c.status}
      data-letter={firstOfLetter ? fold(c.name).charAt(0) : undefined}
      className="scroll-mt-2"
    >
      <button
        type="button"
        onClick={() => setFlow({ card: c, step: "detail", kind: null, photo: null, signature: null, mealTaken: false })}
        className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-left shadow-xs transition hover:border-border-strong active:scale-[0.99] touch-manipulation"
      >
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent"
          aria-hidden
        >
          {c.initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-fg [overflow-wrap:anywhere]">{c.name}</span>
          <span className="block text-sm text-muted sm:truncate">
            {plannedText(c)
              ? `Planifié : ${plannedText(c)} | Pause : ${plannedBreak(c)} min`
              : `${c.team} · pas de shift prévu`}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>
          {c.planned.length
            ? KIOSK_STATUS_LABEL[c.status]
            : c.status === "en_cours" || c.status === "en_pause"
              ? KIOSK_STATUS_LABEL[c.status]
              : "Pointer"}
        </span>
      </button>
    </li>
  );
  const withLetters = (list: KioskCard[]) => {
    const seen = new Set<string>();
    return list.map((c) => {
      const l = fold(c.name).charAt(0);
      const first = !seen.has(l);
      seen.add(l);
      return renderCard(c, first);
    });
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:h-[calc(100dvh-7rem)] lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      {/* Colonne de gauche : heure, consignes, retards, connexion */}
      <aside className="flex min-h-0 min-w-0 flex-col gap-4 rounded-3xl border border-border bg-surface-2/60 p-4">
        <div className="text-center">
          <p className="text-sm font-medium text-muted first-letter:uppercase">{date}</p>
          <p
            className="num font-display text-6xl font-bold sm:text-7xl leading-none tracking-[-0.04em] text-fg tabular-nums"
            aria-live="off"
          >
            {time}
          </p>
          <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{establishmentName}</p>
          {eve && (
            <p className="mt-2 rounded-xl bg-surface px-3 py-1.5 text-sm font-medium text-fg" data-kiosk-eve>
              Service du {eve}, jusqu&apos;à {SERVICE_DAY_CUTOFF_HOUR} h
            </p>
          )}
        </div>
        <p className="flex items-start gap-2 rounded-2xl border border-info/40 bg-info/8 p-3 text-sm text-fg">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
          {board.photoMode === "toujours"
            ? "Photo et signature à chaque pointage."
            : board.photoMode === "hasard"
              ? "Signature à chaque pointage, photo de temps en temps."
              : "Signature à chaque pointage."}
        </p>
        <section
          aria-label="Pas encore arrivés"
          className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-3"
        >
          {notArrived.length ? (
            <ul className="divide-y divide-border">
              {notArrived.map((c) => (
                <li key={c.employeeId} className="flex items-center gap-3 py-2.5">
                  <span
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-bold text-accent"
                    aria-hidden
                  >
                    {c.initials}
                  </span>
                  <p className="min-w-0 text-sm text-fg [overflow-wrap:anywhere]">
                    <span className="font-semibold">{c.name}</span>{" "}
                    {c.missed && c.status !== "en_retard"
                      ? `n'a pas pointé pour le service de ${c.missed.replace(":", " h ")}`
                      : c.status === "absent"
                        ? "n'est pas venu à un shift déjà passé"
                        : "n'a pas enregistré son arrivée"}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            // AP2-12 (v0.741) : sans aucun shift prévu aujourd'hui, « tout le monde est arrivé » laissait croire à un service.
            <p className="p-2 text-sm text-muted">
              {planned.length ? "Tout le monde attendu est arrivé." : "Personne n'est prévu aujourd'hui."}
            </p>
          )}
        </section>
        <div className="flex items-center gap-2">
          <div
            role="status"
            className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border p-3 ${online && !queued ? "border-border bg-surface" : "border-warning/40 bg-warning/8"}`}
          >
            {online ? (
              <Wifi className="h-5 w-5 shrink-0 text-success" aria-hidden />
            ) : (
              <WifiOff className="h-5 w-5 shrink-0 text-warning" aria-hidden />
            )}
            <span className="min-w-0 text-sm">
              <span className="block font-semibold">{online ? "Vous êtes en ligne" : "Hors ligne"}</span>
              <span className="block text-xs text-muted">
                {rejected
                  ? rejected
                  : queued
                    ? `${pluriel(queued, "pointage")} en attente d'envoi`
                    : `Dernière synchronisation ${syncAgo < 1 ? "à l'instant" : `il y a ${syncAgo} minute${syncAgo > 1 ? "s" : ""}`}`}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void flush();
              void refresh();
            }}
            aria-label="Actualiser"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2"
          >
            <RefreshCw className={`h-5 w-5 ${syncing ? "animate-spin" : ""}`} aria-hidden />
          </button>
          {canFull && (
            <button
              type="button"
              onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}
              aria-label="Plein écran"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2"
            >
              <Maximize className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </aside>

      {/* Colonne de droite : les shifts du jour */}
      <section
        className="relative flex min-h-0 min-w-0 flex-col rounded-3xl border border-border bg-surface-2/60 p-3 sm:p-4 sm:pr-9"
        aria-label="Shifts du jour"
      >
        <div
          role="tablist"
          aria-label="Filtrer les shifts"
          className="mb-4 inline-flex self-start rounded-full bg-surface-3 p-1"
        >
          {(
            [
              ["all", `Tous les shifts`],
              ["late", `Pas pointé (${board.late})`],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`min-h-10 rounded-full px-5 text-sm font-semibold touch-manipulation ${tab === k ? "bg-surface text-fg shadow-xs" : "text-muted"}`}
            >
              {l}
            </button>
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
                  <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted">
                    Autres salariés (sans shift prévu aujourd&apos;hui)
                  </h2>
                  <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">{withLetters(others)}</ul>
                </>
              )}
            </>
          )}
        </div>
        {/* Seulement les initiales présentes : les 26 lettres à 44 px dépassaient l'écran d'une tablette. */}
        <nav
          aria-label="Index alphabétique"
          className="absolute inset-y-4 right-0 hidden flex-col items-center overflow-y-auto sm:flex"
        >
          {LETTERS.filter((l) => letters.has(l)).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => jump(l)}
              className="flex min-h-11 w-9 shrink-0 items-center justify-center text-sm font-semibold leading-none text-fg touch-manipulation"
            >
              {l}
            </button>
          ))}
        </nav>
      </section>

      {result && (
        <div
          role={result.tone === "error" ? "alert" : "status"}
          className={`fixed inset-x-4 top-4 z-[60] mx-auto max-w-2xl rounded-2xl p-5 text-center text-lg font-semibold shadow-card ${result.tone === "ok" ? "bg-success text-white" : result.tone === "offline" ? "bg-warning text-white" : "bg-danger text-white"}`}
        >
          {result.text}
        </div>
      )}

      {flow && (
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-coal/45 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kiosk-dialog-title"
        >
          <DialogKeyboard />
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-3xl bg-surface p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="kiosk-dialog-title" className="font-display text-2xl font-bold tracking-[-0.02em]">
                {flow.step === "detail"
                  ? "Détails du shift"
                  : flow.step === "photo"
                    ? "Contrôle de photo"
                    : "Signature"}
              </h2>
              <button
                type="button"
                onClick={() => setFlow(null)}
                aria-label="Fermer"
                className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2"
              >
                <X className="h-6 w-6" aria-hidden />
              </button>
            </div>
            {flow.step === "detail" && (
              <Detail flow={flow} now={now} onMeal={(v) => setFlow({ ...flow, mealTaken: v })} onChoose={choose} />
            )}
            {flow.step === "photo" && (
              <PhotoStep
                required={board.photoMode === "toujours"}
                onDone={(img) => setFlow({ ...flow, photo: img, step: "signature" })}
                onSkip={() => setFlow({ ...flow, photo: null, step: "signature" })}
              />
            )}
            {flow.step === "signature" && (
              <SignatureStep name={flow.card.name} busy={busy} onDone={(img) => void submit(img)} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({
  flow,
  now,
  onMeal,
  onChoose,
}: {
  flow: Flow;
  now: Date | null;
  onMeal: (v: boolean) => void;
  onChoose: (k: ClockKind) => void;
}) {
  const c = flow.card;
  const pt = plannedText(c);
  const row = "flex items-start gap-3 py-3";
  return (
    <div>
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
        <span
          className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent-soft text-lg font-bold text-accent"
          aria-hidden
        >
          {c.initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold [overflow-wrap:anywhere]">{c.name}</p>
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>
            {KIOSK_STATUS_LABEL[c.status]}
          </span>
        </div>
        <p className="num font-display text-3xl font-bold tabular-nums">{now ? fmtTime(now) : ""}</p>
      </div>
      <div className="divide-y divide-border rounded-2xl border border-border px-4">
        <div className={row}>
          <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div>
            <p className="text-xs text-muted">Horaire</p>
            <p className="font-medium">{pt ? `Planifié : ${pt}` : "Pas de shift prévu aujourd'hui"}</p>
            {(c.clocked.in || c.clocked.out) && (
              <p className="text-sm text-muted">
                Émargé : {c.clocked.in ?? "?"} - {c.clocked.out ?? ""}
              </p>
            )}
          </div>
        </div>
        <div className={row}>
          <UtensilsCrossed className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div className="flex-1">
            <p className="text-xs text-muted">Repas</p>
            <p className="font-medium">Avantage en nature{c.mealTaken ? " (pris)" : ""}</p>
            {c.next.includes("out") && (
              <label className="mt-2 flex items-center gap-3 rounded-xl border border-border p-3 text-sm touch-manipulation">
                <input
                  type="checkbox"
                  checked={flow.mealTaken}
                  onChange={(e) => onMeal(e.target.checked)}
                  className="h-6 w-6 accent-[var(--accent)]"
                />
                J&apos;ai pris mon repas sur place
              </label>
            )}
          </div>
        </div>
        <div className={row}>
          <Coffee className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div>
            <p className="text-xs text-muted">Pauses</p>
            <p className="font-medium">Planifié : {plannedBreak(c)} min</p>
            {c.clocked.breakMinutes !== null && (
              <p className="text-sm text-muted">Émargé : {c.clocked.breakMinutes} min</p>
            )}
          </div>
        </div>
      </div>
      {
        <div className="mt-4 grid gap-3">
          {c.next.includes("in") && (
            <button
              type="button"
              onClick={() => onChoose("in")}
              className="h-16 rounded-2xl bg-success text-lg font-semibold text-white touch-manipulation"
            >
              Commencer mon shift
            </button>
          )}
          {c.next.includes("break_start") && (
            <button
              type="button"
              onClick={() => onChoose("break_start")}
              className="h-14 rounded-2xl border border-border bg-surface-2 text-base font-semibold text-fg touch-manipulation"
            >
              Commencer ma pause
            </button>
          )}
          {c.next.includes("break_end") && (
            <button
              type="button"
              onClick={() => onChoose("break_end")}
              className="h-14 rounded-2xl bg-accent text-base font-semibold text-white touch-manipulation"
            >
              Reprendre après la pause
            </button>
          )}
          {c.next.includes("out") && (
            <button
              type="button"
              onClick={() => onChoose("out")}
              className="h-16 rounded-2xl bg-danger text-lg font-semibold text-white touch-manipulation"
            >
              Terminer mon shift
            </button>
          )}
        </div>
      }
    </div>
  );
}

/**
 * Caméra de la borne, ouverte une seule fois puis gardée (v0.248) : chaque nouvel appel à `getUserMedia` peut faire
 * redemander l'autorisation (Safari sur iPad, application installée, ou « Demander » dans les réglages du navigateur).
 * Entre deux pointages, les pistes sont désactivées (aucune image transmise) sans être arrêtées ; elles sont arrêtées
 * quand on quitte la page, ou si l'appareil les a coupées (elles sont alors redemandées).
 */
let sharedCamera: MediaStream | null = null;
let pendingCamera: Promise<MediaStream> | null = null;
function kioskCamera(): Promise<MediaStream> {
  if (sharedCamera && sharedCamera.getVideoTracks().some((t) => t.readyState === "live")) {
    sharedCamera.getTracks().forEach((t) => {
      t.enabled = true;
    });
    return Promise.resolve(sharedCamera);
  }
  pendingCamera ??= navigator.mediaDevices
    .getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
    .then((m) => {
      sharedCamera = m;
      return m;
    })
    .finally(() => {
      pendingCamera = null;
    });
  return pendingCamera;
}
function pauseKioskCamera() {
  sharedCamera?.getTracks().forEach((t) => {
    t.enabled = false;
  });
}
function closeKioskCamera() {
  sharedCamera?.getTracks().forEach((t) => t.stop());
  sharedCamera = null;
}
if (typeof window !== "undefined") window.addEventListener("pagehide", closeKioskCamera);

/** Photo automatique : compte à rebours 3, 2, 1 puis prise de vue (caméra frontale, JPEG 320 px). En mode « à chaque pointage », sans caméra pas de pointage ; sinon on passe à la signature. */
function PhotoStep({
  required,
  onDone,
  onSkip,
}: {
  required: boolean;
  onDone: (jpegBase64: string) => void;
  onSkip: () => void;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [cameraFailed, setFailed] = useState(false);
  const hasCamera = useClientValue(() => !!navigator.mediaDevices, true);
  const failed = !hasCamera || cameraFailed;
  const finished = useRef(false);
  const done = useLatest(onDone);
  // Fonction stable : l'horloge de la borne redessine chaque seconde sans relancer le compte à rebours.
  const finish = useCallback(
    (v: string) => {
      if (!finished.current) {
        finished.current = true;
        done.current(v);
      }
    },
    [done],
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    const el = video.current;
    if (!hasCamera) return;
    kioskCamera()
      .then((m) => {
        if (!alive) return;
        if (el) {
          el.srcObject = m;
          void el.play().catch(() => undefined);
        }
        setCount(3);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    // La caméra n'est pas fermée : elle est mise en veille pour la photo suivante (pas de nouvelle autorisation).
    return () => {
      alive = false;
      if (el) el.srcObject = null;
      pauseKioskCamera();
    };
  }, [attempt, hasCamera]);

  useEffect(() => {
    if (failed || count === null) return;
    if (count > 0) {
      const t = setTimeout(() => setCount(count - 1), 1000);
      return () => clearTimeout(t);
    }
    const v = video.current;
    let out: string | null = null;
    if (v && v.videoWidth) {
      const c = document.createElement("canvas");
      const w = 320,
        h = Math.round((v.videoHeight / v.videoWidth) * w);
      c.width = w;
      c.height = h;
      c.getContext("2d")?.drawImage(v, 0, 0, w, h);
      const url = c.toDataURL("image/jpeg", 0.7);
      out = url.startsWith("data:image/jpeg;base64,") ? url.slice("data:image/jpeg;base64,".length) : null;
    }
    if (out) finish(out);
    else setFailed(true);
  }, [count, failed, finish]);

  return (
    <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
      <div className="relative overflow-hidden rounded-2xl bg-coal">
        <video
          ref={video}
          muted
          playsInline
          className={`aspect-[4/3] w-full -scale-x-100 object-cover ${failed ? "hidden" : ""}`}
          aria-label="Aperçu de la caméra"
        />
        {failed && (
          <div className="grid aspect-[4/3] place-items-center p-6 text-center text-sm text-white/80">
            <div>
              <Camera className="mx-auto mb-2 h-8 w-8" aria-hidden />
              {required
                ? "La photo est obligatoire pour pointer et la caméra ne répond pas."
                : "La caméra ne répond pas."}
              {!required && (
                <button
                  type="button"
                  onClick={onSkip}
                  className="mt-3 block w-full rounded-xl bg-white px-4 py-3 font-semibold text-coal touch-manipulation"
                >
                  Continuer sans photo
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  closeKioskCamera();
                  setFailed(false);
                  setCount(null);
                  setAttempt((n) => n + 1);
                }}
                className="mt-3 block w-full rounded-xl bg-white/15 px-4 py-3 font-semibold text-white touch-manipulation"
              >
                Réessayer
              </button>
              <span className="mt-2 block text-xs text-white/60">
                Pour ne plus avoir à autoriser la caméra : sur iPad, Réglages › Safari › Caméra › Autoriser ; sur
                Android (Chrome), cadenas de la barre d&apos;adresse › Caméra › Autoriser. Toujours rien ? Prévenez
                votre responsable.
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="flex justify-center gap-3 sm:flex-col" aria-live="polite">
        {[3, 2, 1].map((n) => (
          <span key={n} className={`num font-display text-5xl font-bold ${count === n ? "text-fg" : "text-muted/40"}`}>
            {n}
          </span>
        ))}
        <Camera className={`h-10 w-10 ${count === 0 ? "text-fg" : "text-muted/40"}`} aria-hidden />
      </div>
    </div>
  );
}

function SignatureStep({ name, busy, onDone }: { name: string; busy: boolean; onDone: (pngBase64: string) => void }) {
  const [value, setValue] = useState("");
  const png = value.startsWith("data:image/png;base64,") ? value.slice("data:image/png;base64,".length) : "";
  return (
    <div>
      <p className="mb-2 text-center text-lg font-semibold">{name}</p>
      <SignaturePad name="signature" label="Signez dans le cadre" onChange={setValue} canvasClassName="h-56" />
      <button
        type="button"
        disabled={!png || busy}
        onClick={() => onDone(png)}
        className="mt-4 h-14 w-full rounded-2xl bg-accent text-lg font-semibold text-white shadow-accent disabled:opacity-40 touch-manipulation"
      >
        {busy ? "…" : "Signer"}
      </button>
    </div>
  );
}
