"use client";
import { sansAccent } from "@/lib/format/sans-accent";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { useClientValue, useNowSecond } from "@/lib/react/use-client-value";
import { Camera, Clock3, Coffee, Info, Maximize, RefreshCw, UtensilsCrossed, Wifi, WifiOff, X } from "lucide-react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { CLOCK_KIND_LABEL, SERVICE_DAY_CUTOFF_HOUR, type ClockKind } from "@/lib/team/clock";
import { KIOSK_STATUS_LABEL, kioskEveLabel, type KioskStatus } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/team/emargement";
import { AppareilRetire, demanderBorne } from "./envoi";
import type { KioskResult, OfflineResult } from "./requetes";
import {
  KEPT_TEXT,
  SAVED_TEXT,
  agoText,
  clockOffset,
  forToday,
  nextBatch,
  reloadHour,
  sameQueued,
  withQueued,
  type Queued,
  type Refused,
} from "@/lib/team/borne";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";

type PhotoMode = "jamais" | "hasard" | "toujours";
type Board = { cards: KioskCard[]; day: string; syncedAt: string; photoMode: PhotoMode };
/** Part des pointages photographiés en mode « hasard » (même valeur que PHOTO_RANDOM_SHARE côté serveur). */
const RANDOM_SHARE = 0.2;
type Step = "detail" | "photo" | "signature";
type Flow = {
  /** Numéro du geste : une réponse tardive ne touche jamais la fiche ouverte ensuite par quelqu'un d'autre. */
  id: number;
  card: KioskCard;
  step: Step;
  kind: ClockKind | null;
  photo: string | null;
  signature: string | null;
  mealTaken: boolean;
};
type Result = { tone: "ok" | "error" | "offline"; text: string } | null;

const QUEUE_KEY = "altair-pointeuse-file";
const REFUSED_KEY = "altair-pointeuse-refus";
/** Dernier tableau reçu, gardé seulement sur une tablette appairée : la borne rallumée sans réseau n'est pas vide. */
const BOARD_KEY = "altair-pointeuse-tableau";
const RELOAD_KEY = "altair-pointeuse-version";
const IDLE_MS = 60_000;
/** Au-delà, le réseau est tenu pour coupé : le pointage est gardé sur la tablette, le suivant n'attend pas. */
const PUNCH_WAIT_MS = 12_000;
const BOARD_WAIT_MS = 20_000;
const DRAW_WAIT_MS = 4_000;
const SEND_WAIT_MS = 45_000;
/** Actualisation : chaque minute ; coupure constatée, on réessaie plus vite pour revenir en ligne. */
const POLL_MS = 60_000;
const POLL_OFFLINE_MS = 15_000;
/** Écran resté éteint plus de 4 h : la borne se remet à jour au premier rallumage. */
const LONG_SLEEP_MS = 4 * 3600_000;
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
const fmtDayTime = (iso: string) => {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(d);
  return `${day} à ${fmtTime(d).replace(":", " h ")}`;
};
const plannedText = (c: KioskCard) =>
  c.planned.length ? c.planned.map((p) => `${p.start} - ${p.end}`).join(" et ") : null;
const plannedBreak = (c: KioskCard) => c.planned.reduce((t, p) => t + p.breakMinutes, 0);
const fold = (s: string) => sansAccent(s).toUpperCase();

function parseList<T>(raw: string | null): T[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
}
function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
const readQueue = () => parseList<Queued>(stored(QUEUE_KEY));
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
function writeRefused(list: Refused[]) {
  try {
    localStorage.setItem(REFUSED_KEY, JSON.stringify(list));
  } catch {
    // Mémoire pleine : la liste reste au moins affichée jusqu'au rechargement.
  }
}
function savedBoard(establishmentId: string): Board | null {
  try {
    const v = JSON.parse(stored(BOARD_KEY) || "null") as (Board & { establishmentId: string }) | null;
    return v?.establishmentId === establishmentId && Array.isArray(v.cards) ? v : null;
  } catch {
    return null;
  }
}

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
  version,
  device = false,
}: {
  establishmentId: string;
  establishmentName: string;
  initial: Board;
  /** Version d'ALTAIR de la page : la borne se recharge la nuit quand une nouvelle est en ligne. */
  version: string;
  /** Non lu : garde les anciennes actions servies par la page (voir compat.ts). */
  compat?: readonly unknown[];
  /** Tablette appairée (et non le navigateur d'un responsable). */
  device?: boolean;
}) {
  const [board, setBoard] = useState<Board>(initial);
  const [tab, setTab] = useState<"all" | "late">("all");
  const [flow, setFlow] = useState<Flow | null>(null);
  /** Numéro du geste en cours d'envoi. */
  const [busy, setBusy] = useState<number | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [offset, setOffset] = useState(0);
  const tick = useNowSecond();
  const nowMs = tick === null ? null : tick + offset;
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);
  const onlineAtStart = useClientValue(() => navigator.onLine, true);
  const queueAtStart = useClientValue(() => stored(QUEUE_KEY), "");
  const refusedAtStart = useClientValue(() => stored(REFUSED_KEY), "");
  const [onlineState, setOnline] = useState<boolean | null>(null);
  const online = onlineState ?? onlineAtStart;
  const [queueState, setQueue] = useState<Queued[] | null>(null);
  const [refusedState, setRefusedState] = useState<Refused[] | null>(null);
  const queue = useMemo(
    () => (queueState ?? parseList<Queued>(queueAtStart)).filter((x) => x.establishmentId === establishmentId),
    [queueState, queueAtStart, establishmentId],
  );
  const refused = useMemo(
    () => (refusedState ?? parseList<Refused>(refusedAtStart)).filter((x) => x.establishmentId === establishmentId),
    [refusedState, refusedAtStart, establishmentId],
  );
  const queued = queue.length;
  /** Appareil retiré par un responsable, ou session expirée. */
  const [removed, setRemoved] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const canFull = useClientValue(() => !!document.fullscreenEnabled, true);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastJump = useRef({ letter: "", n: 0 });
  const flushing = useRef(false);
  const flowId = useRef(0);
  const offsetRef = useLatest(offset);
  const cardsRef = useLatest(board.cards);
  const flowOpen = useLatest(flow !== null);

  const reloadIfNew = useCallback(
    (served: string | undefined, afterSleep: boolean) => {
      if (!served || served === version || flowOpen.current || readQueue().length) return;
      const at = new Date(Date.now() + offsetRef.current);
      if (!afterSleep && (!reloadHour(at) || document.visibilityState !== "visible")) return;
      try {
        // Une seule fois par version : jamais de rechargements en boucle.
        if (sessionStorage.getItem(RELOAD_KEY) === served) return;
        sessionStorage.setItem(RELOAD_KEY, served);
      } catch {
        return;
      }
      window.location.reload();
    },
    [version, flowOpen, offsetRef],
  );

  const refresh = useCallback(
    async (afterSleep = false) => {
      setSyncing(true);
      try {
        const sent = Date.now();
        const b = await demanderBorne<Board & { version?: string }>("tableau", { establishmentId }, BOARD_WAIT_MS);
        const drift = clockOffset(b.syncedAt, sent, Date.now());
        if (drift !== null) setOffset(drift);
        const next = { cards: b.cards, day: b.day, syncedAt: b.syncedAt, photoMode: b.photoMode };
        setBoard(next);
        setOnline(true);
        setRemoved(false);
        if (device)
          try {
            localStorage.setItem(BOARD_KEY, JSON.stringify({ ...next, establishmentId }));
          } catch {
            // Mémoire pleine : seul le tableau de secours manque, les pointages restent prioritaires.
          }
        reloadIfNew(b.version, afterSleep);
      } catch (e) {
        if (e instanceof AppareilRetire) {
          setRemoved(true);
          try {
            localStorage.removeItem(BOARD_KEY);
          } catch {
            // Rien à effacer.
          }
        } else setOnline(false);
      }
      setSyncing(false);
    },
    [establishmentId, device, reloadIfNew],
  );

  const flush = useCallback(async () => {
    // Minuterie, retour du réseau et bouton « Actualiser » peuvent tomber ensemble : un seul envoi à la fois.
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (;;) {
        // PEO-01 (v0.563) : par paquets, et seuls les pointages envoyés quittent la tablette.
        const batch = nextBatch(readQueue().filter((x) => x.establishmentId === establishmentId));
        if (!batch.length) break;
        const r = await demanderBorne<OfflineResult>("file", { items: batch }, SEND_WAIT_MS);
        if (r.refused.length) {
          // Gardés à l'écran, avec le nom et l'heure, jusqu'à ce que le responsable les ait notés.
          const list = [
            ...parseList<Refused>(stored(REFUSED_KEY)),
            ...r.refused.flatMap(({ index, message }) => {
              const q = batch[index];
              if (!q) return [];
              const { signature: _s, ...rest } = q;
              const name = cardsRef.current.find((c) => c.employeeId === q.employeeId)?.name ?? "Un salarié";
              return [{ ...rest, name, reason: message }];
            }),
          ].slice(-50);
          writeRefused(list);
          setRefusedState(list);
        }
        const settled = batch.filter((_, i) => !r.retry.includes(i));
        writeQueue(readQueue().filter((x) => !settled.some((b) => sameQueued(b, x))));
        setOnline(true);
        if (r.retry.length) break;
      }
    } catch (e) {
      if (e instanceof AppareilRetire) setRemoved(true);
      else setOnline(false);
    } finally {
      flushing.current = false;
    }
  }, [establishmentId, cardsRef]);

  /** Envoie la file, relit le tableau, puis seulement retire de l'écran ce qui est parti (la carte ne recule jamais). */
  const sync = useCallback(
    async (afterSleep = false) => {
      if (readQueue().length) await flush();
      await refresh(afterSleep);
      setQueue(readQueue());
    },
    [flush, refresh],
  );

  useEffect(() => {
    const poll = setInterval(
      () => {
        if (document.visibilityState === "visible") void sync();
      },
      online ? POLL_MS : POLL_OFFLINE_MS,
    );
    return () => clearInterval(poll);
  }, [online, sync]);

  useEffect(() => {
    let hiddenAt: number | null = null;
    const on = () => void sync();
    const off = () => setOnline(false);
    // Écran rallumé : on relit tout de suite, sans attendre la minuterie (arrêtée pendant la veille).
    const seen = () => {
      if (document.visibilityState !== "visible") {
        hiddenAt = Date.now();
        return;
      }
      const slept = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      void sync(slept > LONG_SLEEP_MS);
    };
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", seen);
    // Page rouverte sans réseau : la copie du navigateur peut dater de plusieurs jours, le dernier tableau reçu est plus juste.
    const saved = device ? savedBoard(establishmentId) : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reprise du tableau gardé sur l'appareil (système externe)
    if (saved) setBoard((b) => (saved.syncedAt > b.syncedAt ? saved : b));
    void sync();
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [establishmentId, device, sync]);

  // Une fenêtre laissée ouverte se referme seule : personne ne pointe à la place d'un autre.
  useEffect(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!flow) return;
    idleTimer.current = setTimeout(() => setFlow(null), IDLE_MS);
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [flow]);

  /** Affiche le résultat et referme la fiche de ce geste (`id`), jamais celle ouverte entre-temps par quelqu'un d'autre. */
  const done = (id: number, r: Result) => {
    setResult(r);
    setFlow((f) => (f?.id === id ? null : f));
    setBusy((b) => (b === id ? null : b));
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => setResult(null), r?.tone === "error" ? 6000 : 4000);
  };

  /** `at` : heure du geste, pas celle où l'on constate la coupure. */
  const keepOffline = (f: Flow, kind: ClockKind, at: Date, signature: string, cause = "pas de réseau") => {
    const mealTaken = kind === "out" ? f.mealTaken : undefined;
    const q = [
      ...readQueue(),
      { establishmentId, employeeId: f.card.employeeId, kind, at: at.toISOString(), signature, mealTaken },
    ];
    if (!writeQueue(q)) {
      done(f.id, {
        tone: "error",
        text: `${f.card.name} : ${cause} et la tablette n'a pas pu garder le pointage. Prévenez votre responsable, qui le saisira.`,
      });
      return;
    }
    setQueue(q);
    done(f.id, {
      tone: "offline",
      text: `${f.card.name} : ${KEPT_TEXT[kind]} dès qu'ALTAIR répondra et sera validé${kind === "in" || kind === "break_end" ? "e" : ""} par le responsable.`,
    });
  };

  const choose = (kind: ClockKind) => {
    if (!flow || busy === flow.id) return;
    const { id } = flow;
    // Hors ligne : la signature est demandée et gardée avec le pointage (RH-06) ; pas de photo.
    if (!online || removed) {
      setFlow({ ...flow, kind, step: "signature" });
      return;
    }
    // Photo selon le réglage : jamais, environ 1 pointage sur 5, ou à chaque fois (audit RH-002, CNIL).
    if (board.photoMode !== "hasard") {
      setFlow({ ...flow, kind, step: board.photoMode === "toujours" ? "photo" : "signature" });
      return;
    }
    // A-28 (v0.560) : le tirage au sort est fait par le serveur ; la tablette ne tire elle-même qu'en cas d'erreur.
    setBusy(id);
    void demanderBorne<{ needed: boolean | null }>(
      "photo",
      { establishmentId, employeeId: flow.card.employeeId, kind },
      DRAW_WAIT_MS,
    )
      .catch(logged("shift-kiosk", null))
      .then((r) => {
        const photo = r?.needed ?? Math.random() < RANDOM_SHARE;
        setFlow((f) => (f?.id === id ? { ...f, kind, step: photo ? "photo" : "signature" } : f));
        setBusy((b) => (b === id ? null : b));
      });
  };

  /** Pas de code : la signature (et la photo quand elle est demandée) valide le pointage. */
  const submit = async (signature: string) => {
    if (!flow?.kind || busy === flow.id) return;
    const { card, kind, id } = flow;
    setBusy(id);
    const at = new Date(Date.now() + offset);
    // Un pointage de cette personne attend encore sur la tablette : celui-ci part après lui, dans l'ordre.
    const waiting = readQueue().some((x) => x.establishmentId === establishmentId && x.employeeId === card.employeeId);
    if (!online || removed || waiting) {
      keepOffline(flow, kind, at, signature);
      if (waiting) void sync();
      return;
    }
    try {
      const r = await demanderBorne<KioskResult>(
        "pointer",
        {
          establishmentId,
          employeeId: card.employeeId,
          kind,
          photo: flow.photo,
          signature,
          mealTaken: kind === "out" ? flow.mealTaken : null,
        },
        PUNCH_WAIT_MS,
      );
      if (!r.ok && r.panne) {
        keepOffline(flow, kind, at, signature, "ALTAIR a eu un problème");
        return;
      }
      if (r.ok) {
        const hello =
          kind === "in"
            ? "Bon service"
            : kind === "out"
              ? "Merci et à bientôt"
              : kind === "break_start"
                ? "Bonne pause"
                : "Bon retour";
        done(id, {
          tone: "ok",
          text: `${hello} ${r.firstName} : ${SAVED_TEXT[r.kind]} à ${r.time.replace(":", " h ")}.`,
        });
      } else {
        done(id, { tone: "error", text: r.message });
      }
      void refresh();
    } catch (e) {
      if (e instanceof AppareilRetire) setRemoved(true);
      else setOnline(false);
      keepOffline(flow, kind, at, signature);
    }
  };

  const { cards, stale } = useMemo(() => {
    // Rendu serveur : heure inconnue, le tableau vient d'être lu. Ensuite, un tableau d'un autre jour perd ses horaires.
    const today = now ? forToday(board.cards, board.day, now) : { cards: board.cards, stale: false };
    return { ...today, cards: withQueued(today.cards, queue) };
  }, [board, queue, now]);
  const planned = cards.filter((c) => c.planned.length);
  const others = cards.filter((c) => !c.planned.length);
  // RHP-03 (v0.596) + AP-12 : « Pas venu » (shift passé sans pointage, même avec un shift plus tard) compte avec les retards.
  const missing = (c: { status: string; missed?: string | null }) =>
    c.status === "en_retard" || c.status === "absent" || (!!c.missed && c.status === "a_venir");
  const shown = tab === "late" ? planned.filter(missing) : planned;
  const notArrived = planned.filter(missing);
  const letters = new Set([...shown, ...(tab === "all" ? others : [])].map((c) => fold(c.name).charAt(0)));
  const jump = (l: string) => {
    // Une initiale peut être dans les deux listes (prévus, puis sans shift) : toucher à nouveau la lettre passe à la suivante.
    const found = [...(listRef.current?.querySelectorAll<HTMLElement>(`[data-letter="${l}"]`) ?? [])];
    const n = lastJump.current.letter === l ? (lastJump.current.n + 1) % Math.max(found.length, 1) : 0;
    lastJump.current = { letter: l, n };
    found[n]?.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const syncAgo = agoText(now ? now.getTime() - new Date(board.syncedAt).getTime() : 0);
  const close = () => {
    // Pendant l'envoi, la fiche reste : la réponse arrive en quelques secondes et dit si c'est enregistré.
    if (flow && !(flow.step === "signature" && busy === flow.id)) setFlow(null);
  };

  const renderCard = (c: KioskCard, firstOfLetter: boolean) => (
    <li
      key={c.employeeId}
      data-kiosk-card={c.status}
      data-letter={firstOfLetter ? fold(c.name).charAt(0) : undefined}
      className="scroll-mt-2"
    >
      <button
        type="button"
        onClick={() =>
          setFlow({
            id: ++flowId.current,
            card: c,
            step: "detail",
            kind: null,
            photo: null,
            signature: null,
            mealTaken: false,
          })
        }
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
          <span className="block text-sm text-muted">
            {plannedText(c)
              ? `Planifié : ${plannedText(c)}${plannedBreak(c) ? ` | Pause : ${plannedBreak(c)} min` : ""}`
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
          {/* La date suit l'horloge de l'appareil, connue après l'affichage : sa ligne est gardée (\u00a0). */}
          <p className="text-sm font-medium text-muted first-letter:uppercase">{date || "\u00a0"}</p>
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
        {removed && (
          <div role="alert" className="rounded-2xl border border-danger/40 bg-danger/8 p-3 text-sm" data-kiosk-removed>
            <p className="font-semibold text-fg">
              {device ? "Cette tablette n'est plus reliée à ALTAIR." : "Votre session a expiré."}
            </p>
            <p className="mt-1 text-muted">
              {device
                ? "Un responsable la relie à nouveau avec un code. Les pointages faits en attendant sont gardés ici 24 heures."
                : "Reconnectez-vous. Les pointages faits en attendant sont gardés ici 24 heures."}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 h-11 rounded-full bg-accent px-5 font-semibold text-white touch-manipulation"
            >
              {device ? "Relier la tablette" : "Se reconnecter"}
            </button>
          </div>
        )}
        {stale && (
          <p className="rounded-2xl border border-warning/40 bg-warning/8 p-3 text-sm text-fg" data-kiosk-stale>
            Horaires du jour pas encore reçus : touchez votre nom pour pointer.
          </p>
        )}
        {refused.length > 0 && (
          <div role="alert" className="rounded-2xl border border-danger/40 bg-danger/8 p-3 text-sm" data-kiosk-refused>
            <p className="font-semibold text-fg">
              {pluriel(refused.length, "pointage refusé", "pointages refusés")} : le responsable{" "}
              {refused.length > 1 ? "les" : "le"} saisit à la main
            </p>
            <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto text-fg">
              {refused.map((r) => (
                <li key={`${r.employeeId}-${r.kind}-${r.at}`} className="[overflow-wrap:anywhere]">
                  <span className="font-medium">{r.name}</span> : {CLOCK_KIND_LABEL[r.kind].toLowerCase()} du{" "}
                  {fmtDayTime(r.at)}. <span className="text-muted">{r.reason}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                const rest = parseList<Refused>(stored(REFUSED_KEY)).filter(
                  (x) => x.establishmentId !== establishmentId,
                );
                writeRefused(rest);
                setRefusedState(rest);
              }}
              className="mt-2 h-11 rounded-full border border-border bg-surface px-5 font-semibold text-fg touch-manipulation"
            >
              C&apos;est noté
            </button>
          </div>
        )}
        <section
          aria-label="Pas encore arrivés"
          className="hidden max-h-56 min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-3 sm:block lg:max-h-none"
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
            className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border p-3 ${online && !queued && !removed ? "border-border bg-surface" : "border-warning/40 bg-warning/8"}`}
          >
            {online && !removed ? (
              <Wifi className="h-5 w-5 shrink-0 text-success" aria-hidden />
            ) : (
              <WifiOff className="h-5 w-5 shrink-0 text-warning" aria-hidden />
            )}
            <span className="min-w-0 text-sm">
              <span className="block font-semibold">
                {removed
                  ? device
                    ? "Tablette à relier"
                    : "Session expirée"
                  : online
                    ? "Vous êtes en ligne"
                    : "Hors ligne"}
              </span>
              <span className="block text-xs text-muted">
                {queued ? `${pluriel(queued, "pointage")} en attente d'envoi` : `Dernière mise à jour ${syncAgo}`}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void sync();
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
              ["late", `Pas pointé (${notArrived.length})`],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`min-h-11 rounded-full px-5 text-sm font-semibold touch-manipulation ${tab === k ? "bg-surface text-fg shadow-xs" : "text-muted"}`}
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
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {withLetters(shown)}
              </ul>
              {tab === "all" && others.length > 0 && (
                <>
                  <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted">
                    Autres salariés (sans shift prévu aujourd&apos;hui)
                  </h2>
                  <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {withLetters(others)}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
        {/* Seulement les initiales présentes, à 44 px ; grande équipe : elles se resserrent (24 px au moins) pour rester toutes visibles. */}
        <nav aria-label="Index alphabétique" className="absolute inset-y-4 right-0 hidden sm:block">
          {/* Tablette debout : la page défile, l'index la suit. */}
          <div className="sticky top-4 flex max-h-[min(100%,calc(100dvh-2rem))] flex-col items-center overflow-y-auto">
            {LETTERS.filter((l) => letters.has(l)).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => jump(l)}
                className="flex h-11 min-h-6 w-9 items-center justify-center text-sm font-semibold leading-none text-fg touch-manipulation"
              >
                {l}
              </button>
            ))}
          </div>
        </nav>
      </section>

      {result && (
        <div
          data-kiosk-result={result.tone}
          role={result.tone === "error" ? "alert" : "status"}
          className={`fixed inset-x-4 top-[calc(env(safe-area-inset-top)+1rem)] z-[60] mx-auto max-w-2xl rounded-2xl p-5 text-center text-lg font-semibold shadow-card ${result.tone === "ok" ? "bg-success text-white" : result.tone === "offline" ? "bg-warning text-white" : "bg-danger text-white"}`}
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
                onClick={close}
                disabled={flow.step === "signature" && busy === flow.id}
                aria-label="Fermer"
                className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2 disabled:opacity-40"
              >
                <X className="h-6 w-6" aria-hidden />
              </button>
            </div>
            {flow.step === "detail" && (
              <Detail
                flow={flow}
                now={now}
                busy={busy === flow.id}
                onMeal={(v) => setFlow({ ...flow, mealTaken: v })}
                onChoose={choose}
              />
            )}
            {flow.step === "photo" && (
              <PhotoStep
                required={board.photoMode === "toujours"}
                onDone={(img) => setFlow({ ...flow, photo: img, step: "signature" })}
                onSkip={() => setFlow({ ...flow, photo: null, step: "signature" })}
              />
            )}
            {flow.step === "signature" && (
              <SignatureStep
                name={flow.card.name}
                action={flow.kind ? `${CLOCK_KIND_LABEL[flow.kind]}${now ? ` à ${time.replace(":", " h ")}` : ""}` : ""}
                busy={busy === flow.id}
                onDone={(img) => void submit(img)}
              />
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
  busy,
  onMeal,
  onChoose,
}: {
  flow: Flow;
  now: Date | null;
  busy: boolean;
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
            <p className="font-medium">
              {plannedBreak(c) ? `Planifié : ${plannedBreak(c)} min` : "Pas de pause prévue"}
            </p>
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
              disabled={busy}
              onClick={() => onChoose("in")}
              className="h-16 rounded-2xl bg-success text-lg font-semibold text-white touch-manipulation disabled:opacity-60"
            >
              Commencer mon shift
            </button>
          )}
          {c.next.includes("break_start") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("break_start")}
              className="h-14 rounded-2xl border border-border bg-surface-2 text-base font-semibold text-fg touch-manipulation disabled:opacity-60"
            >
              Commencer ma pause
            </button>
          )}
          {c.next.includes("break_end") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("break_end")}
              className="h-14 rounded-2xl bg-accent text-base font-semibold text-white touch-manipulation disabled:opacity-60"
            >
              Reprendre après la pause
            </button>
          )}
          {c.next.includes("out") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("out")}
              className="h-16 rounded-2xl bg-danger text-lg font-semibold text-white touch-manipulation disabled:opacity-60"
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

function SignatureStep({
  name,
  action,
  busy,
  onDone,
}: {
  name: string;
  /** Ce qui sera enregistré (« Départ à 23 h 10 ») : on voit ce que l'on signe. */
  action: string;
  busy: boolean;
  onDone: (pngBase64: string) => void;
}) {
  const [value, setValue] = useState("");
  const png = value.startsWith("data:image/png;base64,") ? value.slice("data:image/png;base64,".length) : "";
  return (
    <div>
      <p className="text-center text-lg font-semibold [overflow-wrap:anywhere]">{name}</p>
      <p className="mb-2 text-center text-base text-muted" data-kiosk-action>
        {action}
      </p>
      <SignaturePad name="signature" label="Signez dans le cadre" onChange={setValue} canvasClassName="h-56" />
      <button
        type="button"
        disabled={!png || busy}
        onClick={() => onDone(png)}
        className="mt-4 h-14 w-full rounded-2xl bg-accent text-lg font-semibold text-white shadow-accent disabled:opacity-40 touch-manipulation"
      >
        {busy ? "Enregistrement…" : "Signer"}
      </button>
    </div>
  );
}
