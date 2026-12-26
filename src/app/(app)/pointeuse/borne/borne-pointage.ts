"use client";
/** Le geste d'un salarié : choisir, photo, signature, puis envoi ou garde sur la tablette. */

import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { type ClockKind } from "@/lib/team/clock";
import type { KioskCard } from "@/lib/services/team/emargement";
import { AppareilRetire, demanderBorne } from "./envoi";
import type { KioskResult } from "./requetes";
import { KEPT_TEXT, SAVED_TEXT } from "@/lib/team/borne";
import { logged } from "@/lib/fallback";
import { type Flow, type Result } from "./borne-commun";
import { readQueue, writeQueue } from "./borne-memoire";
import { type SynchroBorne } from "./borne-synchro";

/** Part des pointages photographiés en mode « hasard » (même valeur que PHOTO_RANDOM_SHARE côté serveur). */
const RANDOM_SHARE = 0.2;
const IDLE_MS = 60_000;
/** Au-delà, le réseau est tenu pour coupé : le pointage est gardé sur la tablette, le suivant n'attend pas. */
const PUNCH_WAIT_MS = 12_000;
const DRAW_WAIT_MS = 4_000;

export type PointageBorne = ReturnType<typeof usePointageBorne>;

export function usePointageBorne(
  b: SynchroBorne,
  [flow, setFlow]: [Flow | null, Dispatch<SetStateAction<Flow | null>>],
) {
  const { establishmentId, board, offset, online, setOnline, removed, setRemoved, setQueue, sync, refresh } = b;
  /** Numéro du geste en cours d'envoi. */
  const [busy, setBusy] = useState<number | null>(null);
  const [result, setResult] = useState<Result>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flowId = useRef(0);

  // Une fenêtre laissée ouverte se referme seule : personne ne pointe à la place d'un autre.
  useEffect(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!flow) return;
    idleTimer.current = setTimeout(() => setFlow(null), IDLE_MS);
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [flow, setFlow]);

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

  const close = () => {
    // Pendant l'envoi, la fiche reste : la réponse arrive en quelques secondes et dit si c'est enregistré.
    if (flow && !(flow.step === "signature" && busy === flow.id)) setFlow(null);
  };

  const ouvrir = (c: KioskCard) =>
    setFlow({
      id: ++flowId.current,
      card: c,
      step: "detail",
      kind: null,
      photo: null,
      signature: null,
      mealTaken: false,
    });

  return { flow, setFlow, busy, result, ouvrir, choose, submit, close };
}
