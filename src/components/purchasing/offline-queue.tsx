"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { notifyStored, readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { CloudOff } from "lucide-react";

/**
 * Envoi sans réseau (lot 2 Achats, A-17) pour le comptage d'inventaire et la réception : sans réseau, le formulaire est
 * gardé sur l'appareil (champs texte seulement, pas les photos) puis envoyé tout seul au retour du réseau.
 * Un seul envoi en attente par écran (clé), remplacé par le dernier geste.
 */
type Result = { status: string; message: string | null };
const PREFIX = "altair.achats.envoi.";

export function useOfflineQueue(key: string, send: (prev: never, f: FormData) => Promise<Result>) {
  const storeKey = PREFIX + key;
  const waiting = useStored(storeKey) !== null;
  const [sent, setSent] = useState<Result | null>(null);
  // Un seul envoi à la fois : le retour du réseau et l'essai régulier partaient ensemble sur une connexion lente.
  const busy = useRef(false);
  const flush = useCallback(async () => {
    if (busy.current) return;
    let raw: string | null = null;
    raw = readStored(storeKey);
    // AC-08 : on essaie même si le navigateur se croit en ligne (Wi-Fi sans Internet) ; un échec garde le formulaire.
    if (!raw || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    const f = new FormData();
    try {
      for (const [k, v] of JSON.parse(raw) as [string, string][]) f.append(k, v);
    } catch {
      writeStored(storeKey, null);
      return;
    }
    busy.current = true;
    try {
      const r = await send({ status: "idle", message: null } as never, f);
      // Un formulaire gardé pendant l'envoi reste en attente : seul celui qui vient de partir est retiré.
      if (readStored(storeKey) === raw) writeStored(storeKey, null);
      setSent(r);
    } catch {
      /* toujours sans réseau : on réessaiera */
    } finally {
      busy.current = false;
    }
  }, [send, storeKey]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- envoi du formulaire gardé hors ligne dès l'ouverture (système externe : réseau)
    void flush();
    window.addEventListener("online", flush);
    // Réseau revenu sans événement « online » (Wi-Fi connecté sans Internet, cave, chambre froide) : nouvel essai régulier.
    const t = window.setInterval(() => void flush(), RETRY_MS);
    return () => {
      window.removeEventListener("online", flush);
      window.clearInterval(t);
    };
  }, [flush, storeKey]);
  /** À appeler dans onSubmit : true si le formulaire a été gardé (pas de réseau), l'envoi normal est alors annulé. */
  const keepIfOffline = useCallback(
    (e: React.FormEvent<HTMLFormElement>) => {
      if (typeof navigator === "undefined" || navigator.onLine) return false;
      e.preventDefault();
      const f = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter ?? undefined);
      const entries = [...f.entries()].filter((x): x is [string, string] => typeof x[1] === "string");
      try {
        localStorage.setItem(storeKey, JSON.stringify(entries));
      } catch {
        return false;
      }
      notifyStored();
      return true;
    },
    [storeKey],
  );
  /**
   * Action protégée (AC-08, audit Achats du 18/12/2026) : si l'envoi échoue faute de réseau alors que le navigateur se croit
   * en ligne, le formulaire est gardé sur l'appareil au lieu d'afficher la page d'erreur. Les erreurs de Next (redirection,
   * page introuvable) passent. À n'utiliser qu'avec une action qui renvoie un état (pas de redirection attendue).
   */
  const guard = useCallback(
    <S extends Result>(action: (prev: S, f: FormData) => Promise<S>) =>
      async (prev: S, f: FormData): Promise<S> => {
        try {
          return await action(prev, f);
        } catch (e) {
          if (e && typeof e === "object" && "digest" in e) throw e;
          const entries = [...f.entries()].filter((x): x is [string, string] => typeof x[1] === "string");
          try {
            localStorage.setItem(storeKey, JSON.stringify(entries));
          } catch {
            throw e;
          }
          notifyStored();
          return {
            ...prev,
            status: "error",
            message: "Pas de réseau : comptage gardé sur cet appareil, il partira tout seul.",
          } as S;
        }
      },
    [storeKey],
  );
  return { waiting, sent, keepIfOffline, guard };
}

/** Nouvel essai d'un envoi gardé, même sans événement « online » du navigateur. */
const RETRY_MS = 30_000;

export function OfflineNotice({ waiting, sent, what }: { waiting: boolean; sent: Result | null; what: string }) {
  if (waiting)
    return (
      <p
        className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm font-medium text-warning"
        role="status"
        data-offline-waiting
      >
        <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Sans réseau : {what} gardé sur cet appareil, 1 en attente d&apos;envoi. Il partira tout seul au retour du réseau
        (les photos ne sont pas gardées).
      </p>
    );
  if (sent?.message)
    return (
      <p
        className={`rounded-xl px-3 py-2 text-sm font-medium ${sent.status === "error" ? "bg-danger/10 text-danger" : "bg-success/10 text-success"}`}
        role="status"
        data-offline-sent
      >
        Envoyé au retour du réseau : {sent.message}
      </p>
    );
  return null;
}
