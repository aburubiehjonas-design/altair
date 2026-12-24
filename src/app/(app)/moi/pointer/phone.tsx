"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { CLOCK_KIND_LABEL, allowedNext, type ClockKind } from "@/lib/team/clock";
import { offlinePunchBlocked } from "@/lib/team/geofence";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { SignaturePad } from "@/components/ui/signature-pad";
import { SessionPerdue, demanderJson } from "@/lib/web/demande-json";
import { PUNCH_WAIT_MS, ROUTE_POINTAGE, type EnvoiGarde, type EnvoiPointage } from "./types";

/** Envoi des pointages gardés : plus long, il porte plusieurs signatures. */
const FLUSH_WAIT_MS = 30_000;
/** Après un pointage réussi, l'écran repropose les boutons : l'appli reste souvent ouverte jusqu'à la pause ou au départ. */
const DONE_MS = 60_000;

const KIND_CLASS: Record<ClockKind, string> = {
  in: "bg-success",
  out: "bg-danger",
  break_start: "bg-warning",
  break_end: "bg-accent",
};

type Pos = { lat: number; lng: number; accuracy: number };

/**
 * Audit performance PERF-17 (v0.643) : sans réseau, le pointage (heure du téléphone, position, signature) est gardé sur
 * le téléphone puis envoyé au retour du réseau ; ALTAIR l'enregistre « à valider » par le responsable.
 */
type Kept = {
  id: string;
  establishmentId: string;
  kind: ClockKind;
  at: string;
  position: Pos | null;
  signature: string;
};
/** Une file par compte (v0.866) : sur un téléphone partagé, le pointage gardé de l'un ne part jamais au nom d'un autre. */
const LEGACY = "altair.pointage.telephone.hors-ligne";
const keptKey = (userId: string) => `${LEGACY}.${userId}`;
const readKept = (key: string): Kept[] => {
  try {
    const v = JSON.parse(readStored(key) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Kept[]) : [];
  } catch {
    return [];
  }
};

const SESSION =
  "Vous êtes déconnecté : votre pointage est gardé sur ce téléphone. Reconnectez-vous ici pour l'envoyer.";
/** Refus d'un pointage gardé : il est sorti de la file, la personne doit le lire avant qu'il disparaisse. */
type Refus = { id: string; text: string };
const refusKey = (userId: string) => `${keptKey(userId)}:refus`;
const readRefus = (key: string): Refus[] => {
  try {
    const v = JSON.parse(readStored(key) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Refus[]) : [];
  } catch {
    return [];
  }
};
const heure = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })
    .replace(":", " h ");

const jour = (iso: string) =>
  `du ${new Date(iso).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" })}`;

/** ALTAIR a répondu mais n'a pas pu enregistrer (panne, pas un refus). */
class Panne extends Error {}

/** Lit la position du téléphone (GPS précis, sans cache). Rien n'est envoyé si la zone n'est pas demandée. */
function locate(): Promise<Pos | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

/** Boutons de pointage depuis le téléphone, avec contrôle de la zone quand l'établissement en a posé une. */
export function PhonePunch({
  userId,
  establishmentId,
  next,
  zoneRadius,
}: {
  userId: string;
  establishmentId: string;
  next: ClockKind[];
  zoneRadius: number | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  // RH-08 (v0.542) : signature au doigt à chaque pointage, comme à la borne.
  const [signature, setSignature] = useState("");
  const kept = useStored(keptKey(userId));
  const queue = kept ? readKept(keptKey(userId)) : [];
  const waiting = queue.length;
  // Un pointage gardé compte déjà : après une arrivée sans réseau, la suite est la pause ou le départ, pas une 2e arrivée.
  const lastKept = queue.filter((x) => x.establishmentId === establishmentId).at(-1);
  const choices = lastKept ? allowedNext(lastKept.kind) : next;
  const refused = useStored(refusKey(userId)) ? readRefus(refusKey(userId)) : [];
  const flushing = useRef<Promise<void> | null>(null);
  const flush = useCallback((): Promise<void> => {
    // Minuterie et retour du réseau peuvent tomber ensemble : un seul envoi à la fois.
    if (flushing.current) return flushing.current;
    const list = readKept(keptKey(userId));
    if (!list.length || !navigator.onLine) return Promise.resolve();
    const run = async () => {
      try {
        const r = await demanderJson<EnvoiGarde>(
          ROUTE_POINTAGE,
          { demande: "file", userId, items: list.slice(0, 20) },
          FLUSH_WAIT_MS,
        );
        const gone = new Set([...r.done, ...r.rejected.map((x) => x.id)]);
        // Notés avant de vider la file. À part du message du pointage en cours, qui s'efface ou se remplace (AP-102).
        if (r.rejected.length) {
          const added = r.rejected.map((x) => {
            const k = list.find((y) => y.id === x.id);
            return {
              id: x.id,
              text: `${k ? `« ${CLOCK_KIND_LABEL[k.kind]} » ${jour(k.at)} à ${heure(k.at)} : ` : ""}${x.message}`,
            };
          });
          const before = readRefus(refusKey(userId)).filter((x) => !added.some((y) => y.id === x.id));
          writeStored(refusKey(userId), JSON.stringify([...before, ...added].slice(-20)));
        }
        writeStored(keptKey(userId), JSON.stringify(readKept(keptKey(userId)).filter((x) => !gone.has(x.id))));
        if (r.done.length)
          setResult({ ok: true, message: "Pointage gardé hors ligne envoyé : à valider par votre responsable." });
        if (gone.size) router.refresh();
      } catch (e) {
        // Toujours sans réseau : on réessaiera. Session expirée : il faut se reconnecter, le pointage attend.
        if (e instanceof SessionPerdue) setResult({ ok: false, message: SESSION });
      } finally {
        flushing.current = null;
      }
    };
    flushing.current = run();
    return flushing.current;
  }, [router, userId]);
  const punch = (kind: ClockKind) =>
    start(async () => {
      setResult(null);
      // L'heure du geste, pas celle de la fin de la recherche de position.
      const at = new Date().toISOString();
      let position: Pos | null = null;
      if (zoneRadius !== null) {
        setStep("Vérification de votre position…");
        position = await locate();
      }
      setStep("Enregistrement…");
      let r: EnvoiPointage;
      try {
        if (!navigator.onLine) throw new Error("hors ligne");
        // Les pointages gardés partent d'abord : l'ordre arrivée, pause, départ est conservé.
        await flush();
        if (readKept(keptKey(userId)).length) throw new Error("file en attente");
        r = await demanderJson<EnvoiPointage>(
          ROUTE_POINTAGE,
          { demande: "pointer", userId, establishmentId, kind, position, signature },
          PUNCH_WAIT_MS,
        );
        if (r.panne) throw new Panne();
      } catch (e) {
        const lost = e instanceof SessionPerdue;
        const cause = e instanceof Panne ? "ALTAIR a eu un problème" : "Pas de réseau";
        const blocked = lost ? null : offlinePunchBlocked(zoneRadius, position);
        if (blocked) {
          setStep(null);
          setResult({ ok: false, message: `${cause} et ${blocked}` });
          return;
        }
        // Réseau coupé, panne d'ALTAIR (ou réponse perdue) : le pointage est gardé et envoyé dès le retour du réseau.
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        writeStored(
          keptKey(userId),
          JSON.stringify([...readKept(keptKey(userId)), { id, establishmentId, kind, at, position, signature }]),
        );
        // Mémoire du téléphone pleine ou refusée (navigation privée) : jamais « gardée » quand elle ne l'est pas.
        const saved = readKept(keptKey(userId)).some((x) => x.id === id);
        r = saved
          ? {
              ok: !lost,
              message: lost
                ? SESSION
                : `${cause} : pointage « ${CLOCK_KIND_LABEL[kind]} » de ${heure(at)} gardé sur le téléphone. Il partira tout seul (à valider par votre responsable).`,
            }
          : {
              ok: false,
              message: `${cause}, et le téléphone n'a pas pu garder le pointage : pointez sur la borne ou prévenez votre responsable.`,
            };
      }
      setStep(null);
      setResult(r);
      if (r.ok) setSignature(""); // la zone de signature repart vide
      if (r.ok && navigator.onLine) router.refresh();
    });
  useEffect(() => {
    if (!result?.ok) return;
    const t = setTimeout(() => setResult(null), DONE_MS);
    return () => clearTimeout(t);
  }, [result]);
  useEffect(() => {
    // Appli rouverte après une veille : l'état affiché peut dater de plusieurs heures.
    let hiddenAt = 0;
    const onVisible = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > DONE_MS) {
        setResult(null);
        void flush();
        if (navigator.onLine) router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [flush, router]);
  useEffect(() => {
    // Pointages gardés avant la v0.866 (file commune au téléphone) : repris une fois.
    const old = readKept(LEGACY);
    if (old.length) writeStored(keptKey(userId), JSON.stringify([...old, ...readKept(keptKey(userId))]));
    if (readStored(LEGACY) !== null) writeStored(LEGACY, null);

    void flush();
    const go = () => void flush();
    window.addEventListener("online", go);
    // Wi-Fi affiché mais sans internet : le téléphone n'annonce aucun retour du réseau, on réessaie donc chaque minute.
    const retry = setInterval(go, 60_000);
    return () => {
      window.removeEventListener("online", go);
      clearInterval(retry);
    };
  }, [flush, userId]);
  return (
    <div className="mt-4 grid gap-3" data-phone-punch>
      {zoneRadius !== null && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Pointage accepté sur place seulement (zone de {zoneRadius} m). Votre position sert à ce contrôle puis
          n&apos;est pas gardée : seule la distance à l&apos;établissement est notée.
        </p>
      )}
      {waiting > 0 && (
        <p
          role="status"
          className="rounded-tile border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-warning"
          data-phone-kept={waiting}
        >
          {waiting > 1 ? `${waiting} pointages gardés` : "1 pointage gardé"} sur le téléphone : envoi au retour du
          réseau.
        </p>
      )}
      {refused.length > 0 && (
        <div
          role="alert"
          className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger"
          data-phone-refused={refused.length}
        >
          <p className="font-semibold">
            {refused.length > 1
              ? `${refused.length} pointages gardés ont été refusés`
              : "Un pointage gardé a été refusé"}
          </p>
          <ul className="mt-1 space-y-1">
            {refused.map((x) => (
              <li key={x.id}>{x.text}</li>
            ))}
          </ul>
          <p className="mt-1">Prévenez votre responsable : il peut l&apos;ajouter à la main.</p>
          <button
            type="button"
            className="mt-2 min-h-11 font-semibold underline"
            onClick={() => writeStored(refusKey(userId), null)}
          >
            J&apos;ai compris
          </button>
        </div>
      )}
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-tile border px-4 py-3 text-sm font-medium ${result.ok ? "border-success/25 bg-success/8 text-success" : "border-danger/25 bg-danger/8 text-danger"}`}
          data-phone-result={result.ok ? "ok" : "error"}
        >
          {result.message}
          {result.message === SESSION && (
            <a href="/login?suite=/mon-planning/pointer" className="mt-1 flex min-h-11 items-center underline">
              Se reconnecter
            </a>
          )}
        </p>
      )}
      {step && (
        <p role="status" className="text-sm text-muted">
          {step}
        </p>
      )}
      {!result?.ok && choices.length > 0 && (
        <SignaturePad name="signature" label="Signez pour pointer" onChange={setSignature} />
      )}
      {!result?.ok &&
        choices.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => punch(k)}
            disabled={pending || !signature}
            className={`h-14 w-full rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} touch-manipulation disabled:opacity-50`}
          >
            {CLOCK_KIND_LABEL[k]}
          </button>
        ))}
      {!choices.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </div>
  );
}
