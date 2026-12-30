"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { CloudOff } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { recordCleaningAction, syncOfflineHaccpAction, syncOfflineReadingsAction } from "./actions";
import {
  OFFLINE_CHANGED_EVENT,
  cleaningFromForm,
  failedActions,
  pendingActions,
  readActions,
  writeActions,
  type OfflineAction,
} from "@/lib/haccp/offline-actions";
import { HACCP_OFFLINE_PAGES } from "@/lib/haccp/offline-pages";
import {
  formulaireDesPhotos,
  garderPhotos,
  legeresDabord,
  lirePhotos,
  photosDuFormulaire,
  retirerOrphelines,
  retirerPhotos,
} from "@/lib/haccp/photos-en-attente";
import { pendingCount, readQueue, writeQueue, type OfflineBatch } from "@/lib/haccp/offline-queue";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { notifyStored } from "@/lib/react/use-stored";
import type { FormState } from "@/components/ui/action-form";
import { attenteReprise, envoiRedirige, etatEnvoi, limiteEnvoi, suiteDe } from "@/lib/haccp/offline-suite";
import { heureParis } from "@/lib/format/heure-paris";
import { suiteNonConforme, tonReponse } from "@/lib/haccp/ton-reponse";
import { pluriel } from "@/lib/format/pluriel";
import { avecDelai, enFond } from "@/lib/web/coupure-reseau";

export { useEnvoiGarde };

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

/** Reprend un envoi coupé en route sans attendre la minute suivante (tour 26). À appeler à la fin de chaque envoi. */
export function useRepriseEnvoi() {
  const essais = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const affiche = useRef(true);
  useEffect(() => {
    affiche.current = true;
    return () => {
      affiche.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  return useCallback((coupe: boolean, envoyes: number, reprendre: () => void) => {
    window.clearTimeout(timer.current);
    // Quelque chose est passé : le réseau revient, on repart de l'attente la plus courte.
    if (!coupe || envoyes) essais.current = 0;
    if (!coupe || !affiche.current) return;
    const attente = attenteReprise(essais.current++);
    if (attente) timer.current = window.setTimeout(reprendre, attente);
  }, []);
}

export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Demande à l'appareil de ne pas effacer nos saisies gardées quand il manque de place (tour 18). Sans question posée :
 * Firefox, le seul à en poser une, est laissé de côté.
 */
export function protegerStockage() {
  if (!/firefox/i.test(navigator.userAgent)) void navigator.storage?.persist?.().catch(() => false);
}

/** Garde une saisie sur l'appareil ; false si le stockage est indisponible (saisie à refaire au retour du réseau). */
/** Prénom allumé dans « Enregistré par » (tablette appairée) : il signe la saisie, même envoyée plus tard. */
export const personOnScreen = (): string | null =>
  document.querySelector<HTMLElement>('[data-haccp-who] [aria-pressed="true"]')?.dataset.person ?? null;

export function keepOffline(a: OfflineAction): boolean {
  const ok = writeActions(store(), [...readActions(store()), { person: personOnScreen(), ...a }]);
  if (ok) {
    window.dispatchEvent(new Event(OFFLINE_CHANGED_EVENT));
    protegerStockage();
  }
  return ok;
}

/**
 * Saisie gardée avec ses photos (tour 251). « sans-photos » : l'appareil n'a pas pu garder les photos, la saisie oui ; avec
 * `photosObligatoires`, rien n'est alors gardé. « rien » : tout reste à l'écran.
 */
export async function garderAvecPhotos(
  a: OfflineAction,
  f: FormData,
  photosObligatoires = false,
): Promise<"tout" | "sans-photos" | "rien"> {
  // La personne du moment du geste : l'écriture des photos prend un instant.
  const saisie = { ...a, person: personOnScreen() };
  const photos = photosDuFormulaire(f);
  if (!photos.length) return keepOffline(saisie) ? "tout" : "rien";
  // Les photos d'abord : gardée la première, la saisie pouvait partir sans elles.
  const ok = await garderPhotos(a.id, photos);
  if (!ok && photosObligatoires) return "rien";
  if (keepOffline(ok ? { ...saisie, photos: photos.length } : saisie)) return ok ? "tout" : "sans-photos";
  void retirerPhotos(a.id);
  return "rien";
}

/** Ni réseau ni place sur l'appareil : le geste n'est noté nulle part, il faut le dire. */
export const STOCKAGE_PLEIN = "Pas de réseau et stockage de l'appareil indisponible : recommencez au retour du réseau.";

/** Saisie gardée sur l'appareil : « Pas de réseau » seulement si c'est vrai, ALTAIR peut aussi ne plus répondre (tour 218). */
export const messageGarde = (quoi: string, envoye: string) =>
  isOffline()
    ? `Pas de réseau : ${quoi} sur l'appareil, ${envoye} au retour du réseau.`
    : `Envoi impossible pour le moment : ${quoi} sur l'appareil, ${envoye} dès qu'ALTAIR répond.`;

/** Message d'un formulaire dont la saisie gardée vient de partir : il s'efface, le bandeau dit « envoyé » (tour 218). */
export function useMessageGarde<S extends { message: string | null }>(s: S): string | null {
  const [partie, setPartie] = useState<S | null>(null);
  useOfflineSent(() => setPartie(s));
  return partie === s && s.message?.includes("sur l'appareil") ? null : s.message;
}

/** Message d'échec technique du serveur (rien d'enregistré) : la saisie peut être gardée sur l'appareil. */
export const TECHNICAL_FAILURE = "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";

/**
 * Tour 11 HACCP (v0.874) : Wi-Fi affiché sans Internet, l'envoi restait en suspens plusieurs minutes (bouton bloqué sur
 * « Enregistrement… », bandeau d'envoi figé). Passé ce délai, la saisie est gardée sur l'appareil. Réservé aux envois
 * dont le serveur écarte les doublons par l'identifiant d'appareil (tournées, nettoyage, saisies gardées).
 */
export const HACCP_WAIT_MS = 15_000;
/** Avec des photos, l'envoi a le temps de passer sur une 4G faible (20 ko/s) avant d'être gardé sur l'appareil. */
export function haccpWait(f: FormData): number {
  let bytes = 0;
  for (const v of f.values()) if (typeof v !== "string") bytes += v.size;
  return HACCP_WAIT_MS + Math.min(105_000, Math.ceil(bytes / 20));
}

/**
 * HACCP-08 : envoi d'un nettoyage avec repli sur l'appareil. Wi-Fi sans Internet ou serveur injoignable : la saisie est
 * gardée (avec son identifiant d'appareil, donc jamais en double) et envoyée au retour du réseau.
 */
export function cleaningWithFallback(
  clientRef: () => string,
  onKept: (a: OfflineAction | null, kept: boolean, sansPhotos: boolean) => void,
): (prev: FormState, fd: FormData) => Promise<FormState> {
  return async (prev, fd) => {
    const keep = async (): Promise<FormState> => {
      const a = cleaningFromForm(fd, clientRef, new Date());
      const garde = a ? await garderAvecPhotos(a, fd) : "rien";
      const ok = garde !== "rien";
      onKept(a, ok, garde === "sans-photos");
      return ok ? { status: "idle", message: null } : { status: "error", message: STOCKAGE_PLEIN };
    };
    try {
      const r = await avecDelai(recordCleaningAction(prev, fd), haccpWait(fd));
      return r.status === "error" && r.message === TECHNICAL_FAILURE ? await keep() : r;
    } catch {
      return await keep();
    }
  };
}

const onNetwork = (fn: () => void) => {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
};
/**
 * Appli HACCP (v0.896) : demande au service worker de préparer les écrans du jour, pour qu'une tuile touchée en chambre
 * froide s'ouvre même si l'écran n'a pas encore servi. Les liens de la page donnent l'établissement affiché (« ?e= »).
 */
async function prepareOfflinePages() {
  if (!("serviceWorker" in navigator) || isOffline()) return;
  // Navigateur sans service worker (site ouvert sur ordinateur) : rien à préparer.
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) return;
  const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href^='/haccp']")].map(
    (a) => a.getAttribute("href") ?? "",
  );
  const e = links.map((h) => /[?&]e=([0-9a-f-]{36})/.exec(h)?.[1]).find(Boolean);
  reg.active.postMessage({
    type: "altair-haccp-preparer",
    paths: HACCP_OFFLINE_PAGES.map((p) => (e ? `${p}?e=${e}` : p)),
  });
}

/** Tournée reçue en partie (C01-088) : seuls les relevés non pris restent sur l'appareil, avec leur motif. */
export function remaining(b: OfflineBatch, refused?: { clientRef: string; reason: string }[]): OfflineBatch[] {
  const entries = b.entries.filter((e) => refused?.some((r) => r.clientRef === e.clientRef));
  return entries.length ? [{ ...b, entries, error: `${refused![0]!.reason}.` }] : [];
}

/** Une saisie attend ses photos deux heures au plus quand le stockage de l'appareil ne répond pas. */
const ATTENTE_PHOTOS_MS = 2 * 3_600_000;

let readingsBusy = false;
/**
 * Envoie les tournées de température gardées sur l'appareil, depuis n'importe quelle page HACCP (avant, seulement depuis la
 * page Relevés : une tournée faite en chambre froide restait sur la tablette tant qu'on n'y revenait pas).
 */
export async function flushReadings(): Promise<{
  sent: number;
  nonConform: number;
  refused: string | null;
  others: string[];
  coupe: boolean;
}> {
  const out = { sent: 0, nonConform: 0, refused: null as string | null, others: [] as string[], coupe: false };
  if (readingsBusy || isOffline()) return out;
  readingsBusy = true;
  try {
    for (const b of readQueue(store())) {
      if (b.error) continue;
      let r: Awaited<ReturnType<typeof syncOfflineReadingsAction>>;
      try {
        r = await enFond(
          () =>
            syncOfflineReadingsAction({
              establishmentId: b.establishmentId,
              readAt: b.readAt,
              entries: b.entries,
              person: b.person,
              sentAt: new Date().toISOString(),
            }),
          HACCP_WAIT_MS,
        );
      } catch (e) {
        out.coupe = !envoiRedirige(e);
        break;
      }
      if (r.other) out.others.push(b.id);
      if (r.other || r.retry) continue;
      writeQueue(
        store(),
        readQueue(store()).flatMap((x) =>
          x.id !== b.id ? [x] : r.ok ? remaining(x, r.refused) : [{ ...x, error: r.message }],
        ),
      );
      if (r.ok) out.sent += b.entries.length - (r.refused?.length ?? 0);
      out.nonConform += r.nonConform ?? 0;
      if (!r.ok || r.refused?.length) out.refused = r.ok ? `${r.refused![0]!.reason}.` : r.message;
    }
  } finally {
    readingsBusy = false;
    notifyStored();
  }
  return out;
}

/** Un seul envoi à la fois : la page gardée derrière « Qui êtes-vous ? » a son propre bandeau, qui enverrait les mêmes saisies. */
const envoi = { enCours: false };

/**
 * Bandeau des saisies gardées sur l'appareil + envoi automatique (retour du réseau, écran rallumé, toutes les minutes).
 * `attente` : écran « Qui êtes-vous ? » (tour 18). Une tablette rouverte le matin y restait sans rien envoyer, et les saisies
 * de la veille étaient refusées après 12 heures. Chaque saisie est signée par la personne notée au moment du geste.
 */
export function HaccpOfflineSync({ attente = false }: { attente?: boolean }) {
  const [queue, setQueue] = useState<OfflineAction[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [readings, setReadings] = useState<OfflineBatch[]>([]);
  /** Saisies d'un autre compte de cet appareil : gardées, jamais envoyées ni retirées par ce compte-ci. */
  const [others, setOthers] = useState<string[]>([]);
  // La page Relevés envoie et affiche elle-même ses tournées gardées.
  const path = usePathname();
  const onReadings = path === "/haccp/releves" && !attente;
  const offline = useSyncExternalStore(onNetwork, isOffline, () => false);
  useEffect(() => {
    // « Qui êtes-vous ? » : les écrans préparés seraient cette même question, à la place des vrais.
    if (attente) return;
    // Après l'affichage de la page, pour ne pas la ralentir.
    const t = window.setTimeout(() => void prepareOfflinePages().catch(() => {}), 4000);
    return () => window.clearTimeout(t);
  }, [path, offline, attente]);
  /** Heure du dernier essai d'envoi (toutes les minutes), pour prévenir avant la limite. */
  const [vuA, setVuA] = useState(0);
  const [enCours, setEnCours] = useState(false);
  const reprise = useRepriseEnvoi();
  /** Total envoyé depuis le début, reprises comprises : « 115 envoyées » s'affichait pour 220 saisies. */
  const cumul = useRef({ total: 0, nonConform: 0, suite: false });
  const flush = useCallback(
    async function envoyer() {
      setVuA(Date.now());
      setQueue(readActions(store()));
      setReadings(readQueue(store()));
      if (envoi.enCours || isOffline()) return;
      envoi.enCours = true;
      setEnCours(true);
      let sent = 0;
      let effacees = false;
      let nonConform = 0;
      let coupe = false;
      try {
        const notMine: string[] = [];
        // Une mesure pas encore reçue retient la suite du même refroidissement : la fin partait avant elle, puis la mesure
        // était refusée (« déjà terminé »).
        const retenues = new Set<string>();
        for (const a of legeresDabord(readActions(store()))) {
          const suite = suiteDe(a);
          if (a.error || (suite && retenues.has(suite))) continue;
          const photos = a.photos ? await lirePhotos(a.id) : [];
          // Stockage qui ne répond pas : nouvel essai plus tard, tant que la limite d'envoi est loin.
          if (!photos && Date.now() - Date.parse(a.at) < ATTENTE_PHOTOS_MS) continue;
          const joint = photos?.length ? formulaireDesPhotos(photos) : undefined;
          let r: Awaited<ReturnType<typeof syncOfflineHaccpAction>>;
          try {
            r = await enFond(
              () => syncOfflineHaccpAction(a, new Date().toISOString(), joint),
              joint ? haccpWait(joint) : HACCP_WAIT_MS,
            );
          } catch (e) {
            if (envoiRedirige(e)) return;
            coupe = true;
            break;
          }
          if (r.other) notMine.push(a.id);
          if (r.retry && suite) retenues.add(suite);
          if (r.other || r.retry) continue;
          writeActions(
            store(),
            readActions(store()).flatMap((x) => (x.id !== a.id ? [x] : r.ok ? [] : [{ ...x, error: r.message }])),
          );
          if (r.ok) {
            sent++;
            effacees ||= !!a.photos && !joint;
            if (a.photos) void retirerPhotos(a.id);
          }
          nonConform += r.nonConform ?? 0;
          // Le nombre restant descend à vue pendant un long envoi.
          setQueue(readActions(store()));
        }
        if (!onReadings) {
          const t = await flushReadings();
          sent += t.sent;
          nonConform += t.nonConform;
          coupe ||= t.coupe;
          notMine.push(...t.others);
        }
        setOthers(notMine);
        const avant = cumul.current.suite ? cumul.current : { total: 0, nonConform: 0 };
        cumul.current = {
          total: avant.total + sent,
          nonConform: avant.nonConform + nonConform,
          suite: coupe,
        };
        if (sent) {
          setNote(
            `${pluriel(cumul.current.total, "saisie faite sans réseau envoyée", "saisies faites sans réseau envoyées")}${suiteNonConforme(cumul.current.nonConform)}.${effacees ? " Photos introuvables sur l'appareil : la saisie est partie sans elles." : ""}`,
          );
          window.dispatchEvent(new Event(OFFLINE_SENT_EVENT));
        }
      } finally {
        envoi.enCours = false;
        setEnCours(false);
        setQueue(readActions(store()));
        setReadings(readQueue(store()));
        reprise(coupe, sent, () => void envoyer());
      }
    },
    [onReadings, reprise],
  );
  useEffect(() => {
    void retirerOrphelines(() => readActions(store()).map((a) => a.id));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- envoi des saisies gardées hors ligne dès l'ouverture (système externe : réseau)
    void flush();
    const on = () => void flush();
    window.addEventListener("online", on);
    window.addEventListener(OFFLINE_CHANGED_EVENT, on);
    // Téléphone rallumé quelques secondes : l'envoi n'attend pas la minute suivante.
    const visible = () => document.visibilityState === "visible" && on();
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(on, 60_000);
    // Envoyé ou gardé depuis une autre page ouverte : le bandeau suit, au lieu d'annoncer des saisies déjà parties.
    const ailleurs = () => {
      setQueue(readActions(store()));
      setReadings(readQueue(store()));
    };
    window.addEventListener("storage", ailleurs);
    return () => {
      window.removeEventListener("storage", ailleurs);
      window.removeEventListener("online", on);
      window.removeEventListener(OFFLINE_CHANGED_EVENT, on);
      document.removeEventListener("visibilitychange", visible);
      window.clearInterval(timer);
    };
  }, [flush]);
  const mine = <T extends { id: string }>(l: T[]) => l.filter((x) => !others.includes(x.id));
  const temps = onReadings ? [] : mine(readings);
  const pending = pendingActions(mine(queue)) + pendingCount(temps.filter((b) => !b.error)),
    failed = failedActions(queue),
    badTemps = pendingCount(temps.filter((b) => b.error));
  const foreign = others.length;
  const limite = limiteEnvoi(
    [
      ...mine(queue)
        .filter((a) => !a.error)
        .map((a) => a.at),
      ...temps.filter((b) => !b.error).map((b) => b.readAt),
    ],
    vuA,
  );
  if (!pending && !failed.length && !badTemps && !foreign && !note) {
    if (!offline) return null;
    return (
      <p
        role="status"
        data-haccp-sans-reseau
        className="mb-4 flex items-center gap-2 rounded-2xl border border-warning/30 bg-warning/8 px-4 py-3 text-sm font-medium"
      >
        <CloudOff className="h-4 w-4 shrink-0" aria-hidden />
        Pas de réseau&nbsp;: vous voyez la dernière copie de cet écran.
      </p>
    );
  }
  const drop = () => {
    if (failed[0]?.photos) void retirerPhotos(failed[0].id);
    writeActions(
      store(),
      // Seule la saisie refusée affichée est retirée : les autres refus s'affichent ensuite un par un.
      readActions(store()).filter((a) => a.id !== failed[0]?.id),
    );
    setQueue(readActions(store()));
  };
  /** Le motif a pu disparaître (fiche remise en service, responsable connecté) : nouvel essai de la saisie affichée. */
  const again = () => {
    writeActions(
      store(),
      readActions(store()).map((a) => (a.id === failed[0]?.id ? { ...a, error: null } : a)),
    );
    void flush();
  };
  return (
    <div
      data-haccp-offline
      aria-live="polite"
      className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm ${pending || failed.length || badTemps || foreign || (note && tonReponse("success", note) === "warning") ? "border-warning/30 bg-warning/8" : "border-success/30 bg-success/8"}`}
    >
      <span className="inline-flex items-center gap-2 font-medium">
        {(pending > 0 || failed.length > 0 || badTemps > 0 || foreign > 0) && (
          <CloudOff className="h-4 w-4 shrink-0" aria-hidden />
        )}
        {failed.length
          ? `Refusé : ${failed[0]!.label} (${failed[0]!.error})${failed.length > 1 ? `, et ${pluriel(failed.length - 1, "autre refus", "autres refus")}` : ""}`
          : pending > 0
            ? `${pluriel(pending, "saisie gardée")} sur l'appareil : ${etatEnvoi(offline, enCours)}`
            : badTemps > 0
              ? `${pluriel(badTemps, "relevé refusé", "relevés refusés")} au retour du réseau.`
              : (note ??
                `${pluriel(foreign, "saisie gardée")} par un autre compte de cet appareil : envoi à sa prochaine connexion.`)}
      </span>
      {pending > 0 && limite && (
        <span className="basis-full font-semibold text-danger" data-haccp-limite>
          À envoyer avant {heureParis(limite)}&nbsp;: passé 12 heures, seul un responsable HACCP peut le faire.
          Rapprochez l&apos;appareil du Wi-Fi.
        </span>
      )}
      <span className="flex gap-2">
        {pending > 0 && (
          <button
            type="button"
            onClick={() => void flush()}
            disabled={enCours}
            className="min-h-11 rounded-xl border border-border bg-surface px-3 font-semibold shadow-xs disabled:opacity-60"
          >
            Envoyer
          </button>
        )}
        {badTemps > 0 && !attente && (
          <Link
            href={`/haccp/releves?e=${temps.find((b) => b.error)?.establishmentId ?? ""}`}
            className="inline-flex min-h-11 items-center rounded-xl border border-border bg-surface px-3 font-semibold shadow-xs"
          >
            Voir les relevés
          </Link>
        )}
        {failed.length > 0 && (
          <button
            type="button"
            onClick={again}
            className="min-h-11 rounded-xl border border-border bg-surface px-3 font-semibold shadow-xs"
          >
            Réessayer
          </button>
        )}
        {failed.length > 0 && !attente && (
          <button
            type="button"
            onClick={drop}
            className="min-h-11 rounded-xl border border-danger/30 bg-surface px-3 font-semibold text-danger"
          >
            Retirer
          </button>
        )}
        {!pending && !failed.length && !badTemps && note && (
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
  const [plein, setPlein] = useState(false);
  const [ref] = useState(() => crypto.randomUUID());
  // v0.896 : comme le nettoyage, « gardé sur l'appareil » s'affiche sans attendre la requête en suspens (Wi-Fi sans Internet).
  const [s, action, pending] = useEnvoiGarde(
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
    else setPlein(true);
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
      {(plein || (s.status === "error" && s.message)) && (
        <p role="alert" className="text-sm text-danger">
          {plein ? STOCKAGE_PLEIN : s.message}
        </p>
      )}
    </form>
  );
}
