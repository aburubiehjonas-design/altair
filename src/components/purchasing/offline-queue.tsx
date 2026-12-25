"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { CloudOff } from "lucide-react";
import { avecDelai, enFond } from "@/lib/web/coupure-reseau";
import { auteurDe, compteOuvert, compteToujoursOuvert } from "@/lib/web/compte-ouvert";
import { OFFLINE_SEND_PREFIX as PREFIX, isRedirect, readKeptForm, writeKeptForm } from "@/lib/purchasing/offline-send";

/**
 * Envoi sans réseau (lot 2 Achats, A-17) pour le comptage d'inventaire et la réception : sans réseau, le formulaire est
 * gardé sur l'appareil (champs texte seulement, pas les photos) puis envoyé tout seul au retour du réseau.
 * Un seul envoi en attente par écran (clé), remplacé par le dernier geste. Il part au nom de la personne qui l'a saisi :
 * rouvert avec un autre compte, il attend que celui-ci choisisse.
 */
type Result = { status: string; message: string | null };
/** Wi-Fi affiché sans Internet : passé ce délai, la saisie est gardée sur l'appareil au lieu d'attendre des minutes. */
const WAIT_MS = 20_000;

export function useOfflineQueue(key: string, send: (prev: never, f: FormData) => Promise<Result>) {
  const storeKey = PREFIX + key;
  /** Message du serveur quand il a refusé le formulaire gardé : la saisie reste sur l'appareil jusqu'au choix de la personne. */
  const refusedKey = `${storeKey}.refus`;
  const refused = useStored(refusedKey);
  const kept = useStored(storeKey);
  const waiting = kept !== null;
  const other = useMemo(() => auteurDe(readKeptForm(kept)?.account, compteOuvert()) !== "moi", [kept]);
  /** Champs en attente d'envoi, pour les remontrer dans un écran rouvert sans réseau. */
  const fields = useMemo(() => readKeptForm(kept)?.fields ?? null, [kept]);
  const [sent, setSent] = useState<Result | null>(null);
  // Un seul envoi à la fois : le retour du réseau et l'essai régulier partaient ensemble sur une connexion lente.
  const busy = useRef(false);
  const flush = useCallback(async () => {
    if (busy.current) return;
    let raw: string | null = null;
    raw = readStored(storeKey);
    // AC-08 : on essaie même si le navigateur se croit en ligne (Wi-Fi sans Internet) ; un échec garde le formulaire.
    if (!raw || readStored(refusedKey) !== null || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    const form = readKeptForm(raw);
    if (!form) {
      writeStored(storeKey, null);
      return;
    }
    if (auteurDe(form.account, compteOuvert()) !== "moi") return;
    const f = new FormData();
    for (const [k, v] of form.fields) f.append(k, v);
    busy.current = true;
    try {
      if (!(await compteToujoursOuvert(compteOuvert()))) return;
      const r = await enFond(() => send({ status: "idle", message: null } as never, f), WAIT_MS);
      // Un formulaire gardé pendant l'envoi reste en attente : seul celui qui vient de partir est retiré.
      if (readStored(storeKey) !== raw) return;
      if (r.status === "error") {
        writeStored(refusedKey, r.message ?? "saisie refusée");
        return;
      }
      writeStored(storeKey, null);
      setSent(r);
    } catch (e) {
      // Une redirection est la réponse d'un envoi réussi (la réception ouvre la commande reçue) : plus rien en attente.
      if (isRedirect(e) && readStored(storeKey) === raw) writeStored(storeKey, null);
      /* sinon toujours sans réseau : on réessaiera */
    } finally {
      busy.current = false;
    }
  }, [send, storeKey, refusedKey]);
  const retry = useCallback(() => {
    writeStored(refusedKey, null);
    void flush();
  }, [flush, refusedKey]);
  /** Saisie d'un autre compte, reprise par la personne connectée : elle part à son nom, par son choix. */
  const adopt = useCallback(() => {
    const form = readKeptForm(readStored(storeKey));
    if (form) writeStored(storeKey, writeKeptForm({ ...form, account: compteOuvert() }));
    retry();
  }, [retry, storeKey]);
  const drop = useCallback(() => {
    writeStored(storeKey, null);
    writeStored(refusedKey, null);
  }, [storeKey, refusedKey]);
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
        localStorage.setItem(storeKey, writeKeptForm({ account: compteOuvert(), fields: entries }));
      } catch {
        return false;
      }
      setSent(null);
      writeStored(refusedKey, null);
      return true;
    },
    [storeKey, refusedKey],
  );
  /**
   * Action protégée (AC-08, audit Achats du 18/12/2026) : si l'envoi échoue faute de réseau alors que le navigateur se croit
   * en ligne, ou reste en suspens, le formulaire est gardé sur l'appareil au lieu d'afficher la page d'erreur. Les erreurs de Next (redirection,
   * page introuvable) passent. À utiliser avec `useEnvoiGarde` : `useActionState` attendrait la requête en suspens.
   */
  const guard = useCallback(
    <S extends Result>(action: (prev: S, f: FormData) => Promise<S>) =>
      async (prev: S, f: FormData): Promise<S> => {
        try {
          return await avecDelai(action(prev, f), WAIT_MS);
        } catch (e) {
          if (e && typeof e === "object" && "digest" in e) throw e;
          const entries = [...f.entries()].filter((x): x is [string, string] => typeof x[1] === "string");
          try {
            localStorage.setItem(storeKey, writeKeptForm({ account: compteOuvert(), fields: entries }));
          } catch {
            throw e;
          }
          writeStored(refusedKey, null);
          return {
            ...prev,
            status: "error",
            message: "Pas de réseau : saisie gardée sur cet appareil, elle partira toute seule.",
          } as S;
        }
      },
    [storeKey, refusedKey],
  );
  return { waiting, other, fields, sent, refused, retry, adopt, drop, keepIfOffline, guard };
}

/** Nouvel essai d'un envoi gardé, même sans événement « online » du navigateur. */
const RETRY_MS = 30_000;

export function OfflineNotice({
  queue: { waiting, other, sent, refused, retry, adopt, drop },
  what,
}: {
  queue: Pick<
    ReturnType<typeof useOfflineQueue>,
    "waiting" | "other" | "sent" | "refused" | "retry" | "adopt" | "drop"
  >;
  what: string;
}) {
  if (waiting && other)
    return (
      <div
        className="rounded-xl bg-warning/10 px-3 py-2 text-sm font-medium text-warning"
        role="alert"
        data-offline-other
      >
        <p>Saisie gardée sur cet appareil avec un autre compte ({what}). Elle attend ce compte, ou votre choix.</p>
        <p className="mt-1 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={adopt}
            className="min-h-11 rounded-btn border border-border bg-surface px-3 text-fg"
          >
            Envoyer à mon nom
          </button>
          <button
            type="button"
            onClick={drop}
            className="min-h-11 rounded-btn border border-danger/30 bg-surface px-3 text-danger"
          >
            Abandonner cette saisie
          </button>
        </p>
      </div>
    );
  if (waiting && refused !== null)
    return (
      <div
        className="rounded-xl bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
        role="alert"
        data-offline-refused
      >
        <p>
          Refusé au retour du réseau ({what}) : {refused}
        </p>
        <p className="mt-1 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={retry}
            className="min-h-11 rounded-btn border border-border bg-surface px-3 text-fg"
          >
            Réessayer
          </button>
          <button
            type="button"
            onClick={drop}
            className="min-h-11 rounded-btn border border-danger/30 bg-surface px-3 text-danger"
          >
            Abandonner cette saisie
          </button>
        </p>
      </div>
    );
  if (waiting)
    return (
      <p
        className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm font-medium text-warning"
        role="status"
        data-offline-waiting
      >
        <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Sans réseau : {what} est sur cet appareil, en attente d&apos;envoi. Départ tout seul au retour du réseau, cet
        écran ouvert (les photos ne sont pas gardées).
      </p>
    );
  if (sent?.message)
    return (
      <p
        className="rounded-xl bg-success/10 px-3 py-2 text-sm font-medium text-success"
        role="status"
        data-offline-sent
      >
        Envoyé au retour du réseau : {sent.message}
      </p>
    );
  return null;
}
