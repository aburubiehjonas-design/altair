"use client";
/** La borne et le serveur : tableau du jour, coupures, pointages gardés puis envoyés dans l'ordre. */

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { useClientValue, useNowSecond } from "@/lib/react/use-client-value";
import { AppareilRetire, demanderBorne } from "./envoi";
import type { OfflineResult } from "./requetes";
import {
  addRefused,
  clockOffset,
  nextBatch,
  reloadHour,
  withoutSettled,
  type Queued,
  type Refused,
} from "@/lib/team/borne";
import { type Board } from "./borne-commun";
import {
  BOARD_KEY,
  QUEUE_KEY,
  REFUSED_KEY,
  RELOAD_KEY,
  parseList,
  stored,
  storedAtStart,
  readQueue,
  writeQueue,
  writeRefused,
  savedBoard,
} from "./borne-memoire";

/** Au-delà, le réseau est tenu pour coupé. */
const BOARD_WAIT_MS = 20_000;
const SEND_WAIT_MS = 45_000;
/** Actualisation : chaque minute ; coupure constatée, on réessaie plus vite pour revenir en ligne. */
const POLL_MS = 60_000;
const POLL_OFFLINE_MS = 15_000;
/** Écran resté éteint plus de 4 h : la borne se remet à jour au premier rallumage. */
const LONG_SLEEP_MS = 4 * 3600_000;

export interface EntreeSynchro {
  establishmentId: string;
  initial: Board;
  version: string;
  device: boolean;
  /** Une fiche est ouverte : la borne ne se recharge pas. */
  flowOpen: RefObject<boolean>;
}
export type SynchroBorne = ReturnType<typeof useSynchroBorne>;

export function useSynchroBorne({ establishmentId, initial, version, device, flowOpen }: EntreeSynchro) {
  const [board, setBoard] = useState<Board>(initial);
  const [offset, setOffset] = useState(0);
  const tick = useNowSecond();
  const nowMs = tick === null ? null : tick + offset;
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);
  const onlineAtStart = useClientValue(() => navigator.onLine, true);
  const [atStart] = useState(() => ({ queue: storedAtStart(QUEUE_KEY), refused: storedAtStart(REFUSED_KEY) }));
  const queueAtStart = useClientValue(atStart.queue, "");
  const refusedAtStart = useClientValue(atStart.refused, "");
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
  const flushing = useRef(false);
  const offsetRef = useLatest(offset);
  const cardsRef = useLatest(board.cards);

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
    let refusals: Refused[] | null = null;
    try {
      // Relue seulement après chaque réponse : un pointage a pu s'y ajouter pendant l'envoi.
      let left = readQueue();
      for (;;) {
        // PEO-01 (v0.563) : par paquets, et seuls les pointages envoyés quittent la tablette.
        const batch = nextBatch(left.filter((x) => x.establishmentId === establishmentId));
        if (!batch.length) break;
        const r = await demanderBorne<OfflineResult>("file", { items: batch }, SEND_WAIT_MS);
        let kept = true;
        if (r.refused.length) {
          // Gardés à l'écran, avec le nom et l'heure, jusqu'à ce que le responsable les ait notés.
          refusals = addRefused(
            refusals ?? parseList<Refused>(stored(REFUSED_KEY)),
            r.refused.flatMap(({ index, message }) => {
              const q = batch[index];
              if (!q) return [];
              const { signature: _s, ...rest } = q;
              const name = cardsRef.current.find((c) => c.employeeId === q.employeeId)?.name ?? "Un salarié";
              return [{ ...rest, name, reason: message }];
            }),
          );
          kept = writeRefused(refusals);
        }
        const settled = batch.filter((_, i) => !r.retry.includes(i));
        left = withoutSettled(readQueue(), settled);
        writeQueue(left);
        // Mémoire pleine : la file vient de libérer de la place, les refus sont écrits de nouveau.
        if (!kept) writeRefused(refusals!);
        setOnline(true);
        if (r.retry.length) break;
      }
    } catch (e) {
      if (e instanceof AppareilRetire) setRemoved(true);
      else setOnline(false);
    } finally {
      // Affichés en une fois : une longue coupure peut en faire refuser des centaines, paquet après paquet.
      if (refusals) setRefusedState(refusals);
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

  /** Le responsable a noté les refus de cet établissement. */
  const noterRefus = () => {
    const rest = parseList<Refused>(stored(REFUSED_KEY)).filter((x) => x.establishmentId !== establishmentId);
    writeRefused(rest);
    setRefusedState(rest);
  };

  return {
    establishmentId,
    device,
    board,
    offset,
    now,
    online,
    setOnline,
    removed,
    setRemoved,
    queue,
    queued,
    setQueue,
    refused,
    noterRefus,
    syncing,
    sync,
    refresh,
  };
}
