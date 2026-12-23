"use client";
import { useActionState, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CloudOff } from "lucide-react";
import { recordCleaningAction, syncOfflineHaccpAction } from "./actions";
import {
  OFFLINE_CHANGED_EVENT,
  cleaningFromForm,
  failedActions,
  pendingActions,
  readActions,
  writeActions,
  type OfflineAction,
} from "@/lib/haccp/offline-actions";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

/**
 * H-12 (audit HACCP v0.429) : nettoyage et listes de contrôle validés sans réseau. La saisie est gardée sur l'appareil
 * avec son heure réelle, puis envoyée toute seule au retour du réseau (bandeau en haut des pages HACCP).
 */
const store = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
/** R2-01 (tour 2, v0.776) : envoyé quand des saisies gardées sans réseau sont parties (les formulaires effacent alors
 * leur message « Pas de réseau : … gardé sur l'appareil », qui restait affiché à côté de « envoyée »). */
export const OFFLINE_SENT_EVENT = "altair:haccp-hors-ligne-envoye";
export function useOfflineSent(fn: () => void) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    const on = () => ref.current();
    window.addEventListener(OFFLINE_SENT_EVENT, on);
    return () => window.removeEventListener(OFFLINE_SENT_EVENT, on);
  }, []);
}

export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** Garde une saisie sur l'appareil ; false si le stockage est indisponible (saisie à refaire au retour du réseau). */
export function keepOffline(a: OfflineAction): boolean {
  const ok = writeActions(store(), [...readActions(store()), a]);
  if (ok) window.dispatchEvent(new Event(OFFLINE_CHANGED_EVENT));
  return ok;
}

/** Message d'échec technique du serveur (rien d'enregistré) : la saisie peut être gardée sur l'appareil. */
export const TECHNICAL_FAILURE = "Erreur technique : rien n'a été enregistré.";

/**
 * HACCP-08 : envoi d'un nettoyage avec repli sur l'appareil. Wi-Fi sans Internet ou serveur injoignable : la saisie est
 * gardée (avec son identifiant d'appareil, donc jamais en double) et envoyée au retour du réseau.
 */
export function cleaningWithFallback(
  clientRef: () => string,
  onKept: (a: OfflineAction | null, kept: boolean) => void,
): (prev: FormState, fd: FormData) => Promise<FormState> {
  return async (prev, fd) => {
    const keep = (): FormState => {
      const a = cleaningFromForm(fd, clientRef, new Date());
      onKept(a, !!a && keepOffline(a));
      return { status: "idle", message: null };
    };
    try {
      const r = await recordCleaningAction(prev, fd);
      return r.status === "error" && r.message === TECHNICAL_FAILURE ? keep() : r;
    } catch {
      return keep();
    }
  };
}

/** Bandeau des saisies gardées sur l'appareil + envoi automatique (retour du réseau, toutes les minutes). */
export function HaccpOfflineSync() {
  const [queue, setQueue] = useState<OfflineAction[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);
  const flush = useCallback(async () => {
    setQueue(readActions(store()));
    if (busy.current || isOffline()) return;
    busy.current = true;
    try {
      let sent = 0;
      for (const a of readActions(store())) {
        if (a.error) continue;
        let r: Awaited<ReturnType<typeof syncOfflineHaccpAction>>;
        try {
          r = await syncOfflineHaccpAction(a);
        } catch {
          break;
        }
        if (r.retry) break;
        writeActions(
          store(),
          readActions(store()).flatMap((x) => (x.id !== a.id ? [x] : r.ok ? [] : [{ ...x, error: r.message }])),
        );
        if (r.ok) sent++;
      }
      if (sent) {
        setNote(`${pluriel(sent, "saisie faite sans réseau envoyée", "saisies faites sans réseau envoyées")}.`);
        window.dispatchEvent(new Event(OFFLINE_SENT_EVENT));
      }
    } finally {
      busy.current = false;
      setQueue(readActions(store()));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- envoi des saisies gardées hors ligne dès l'ouverture (système externe : réseau)
    void flush();
    const on = () => void flush();
    window.addEventListener("online", on);
    window.addEventListener(OFFLINE_CHANGED_EVENT, on);
    const timer = window.setInterval(on, 60_000);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener(OFFLINE_CHANGED_EVENT, on);
      window.clearInterval(timer);
    };
  }, [flush]);
  const pending = pendingActions(queue),
    failed = failedActions(queue);
  if (!pending && !failed.length && !note) return null;
  const drop = () => {
    writeActions(
      store(),
      // Seule la saisie refusée affichée est retirée : les autres refus s'affichent ensuite un par un.
      readActions(store()).filter((a) => a.id !== failed[0]?.id),
    );
    setQueue(readActions(store()));
  };
  return (
    <div
      data-haccp-offline
      aria-live="polite"
      className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm ${pending || failed.length ? "border-warning/30 bg-warning/8" : "border-success/30 bg-success/8"}`}
    >
      <span className="inline-flex items-center gap-2 font-medium">
        {(pending > 0 || failed.length > 0) && <CloudOff className="h-4 w-4 shrink-0" aria-hidden />}
        {failed.length
          ? `Refusé : ${failed[0]!.label} (${failed[0]!.error})${failed.length > 1 ? `, et ${pluriel(failed.length - 1, "autre refus", "autres refus")}` : ""}`
          : pending > 0
            ? `${pluriel(pending, "saisie gardée")} sur l'appareil : envoi dès le retour du réseau.`
            : note}
      </span>
      <span className="flex gap-2">
        {pending > 0 && (
          <button
            type="button"
            onClick={() => void flush()}
            className="min-h-11 rounded-xl border border-border bg-surface px-3 font-semibold shadow-xs"
          >
            Envoyer
          </button>
        )}
        {failed.length > 0 && (
          <button
            type="button"
            onClick={drop}
            className="min-h-11 rounded-xl border border-danger/30 bg-surface px-3 font-semibold text-danger"
          >
            Retirer
          </button>
        )}
        {!pending && !failed.length && (
          <button type="button" onClick={() => setNote(null)} className="min-h-11 rounded-xl px-3 text-muted">
            OK
          </button>
        )}
      </span>
    </div>
  );
}

const idle: FormState = { status: "idle", message: null };

/** « C'est fait » du nettoyage sur « À faire maintenant » : marche aussi sans réseau. */
export function NowCleaningButton({
  establishmentId,
  taskId,
  label,
  className,
}: {
  establishmentId: string;
  taskId: string;
  label: ReactNode;
  className: string;
}) {
  const [kept, setKept] = useState(false);
  const [ref] = useState(() => crypto.randomUUID());
  const [s, action, pending] = useActionState(
    cleaningWithFallback(
      () => ref,
      (_a, ok) => setKept(ok),
    ),
    idle,
  );
  const submit = (e: FormEvent<HTMLFormElement>) => {
    if (!isOffline()) return;
    e.preventDefault();
    const a = cleaningFromForm(new FormData(e.currentTarget), () => ref, new Date());
    if (a && keepOffline(a)) setKept(true);
  };
  if (kept)
    return (
      <p className="rounded-2xl border border-warning/30 bg-warning/8 px-4 py-3 text-sm font-semibold">
        Gardé sur l&apos;appareil, envoyé au retour du réseau.
      </p>
    );
  return (
    <form action={action} onSubmit={submit} className="space-y-2">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="clientRef" value={ref} />
      <button type="submit" disabled={pending} className={className}>
        {pending ? "Enregistrement…" : label}
      </button>
      {s.status === "error" && s.message && (
        <p role="alert" className="text-sm text-danger">
          {s.message}
        </p>
      )}
    </form>
  );
}
