"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { phoneOfflineAction, phonePunchAction } from "../actions";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { SignaturePad } from "@/components/ui/signature-pad";
import { avecDelai } from "@/lib/web/coupure-reseau";

/** Au-delà, le réseau est tenu pour coupé : le pointage est gardé sur le téléphone. */
const PUNCH_WAIT_MS = 12_000;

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
  const punch = (kind: ClockKind) =>
    start(async () => {
      setResult(null);
      let position: Pos | null = null;
      if (zoneRadius !== null) {
        setStep("Vérification de votre position…");
        position = await locate();
      }
      setStep("Enregistrement…");
      const at = new Date().toISOString();
      let r: { ok: boolean; message: string };
      try {
        if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("hors ligne");
        r = await avecDelai(phonePunchAction({ establishmentId, kind, position, signature }), PUNCH_WAIT_MS);
      } catch {
        // Réseau coupé (ou réponse perdue) : le pointage est gardé et envoyé dès le retour du réseau.
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        writeStored(
          keptKey(userId),
          JSON.stringify([...readKept(keptKey(userId)), { id, establishmentId, kind, at, position, signature }]),
        );
        // Mémoire du téléphone pleine ou refusée (navigation privée) : jamais « gardée » quand elle ne l'est pas.
        r = readKept(keptKey(userId)).some((x) => x.id === id)
          ? {
              ok: true,
              message: `Pas de réseau : « ${CLOCK_KIND_LABEL[kind]} » gardée sur le téléphone à ${new Date(at).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}, envoyée au retour du réseau (à valider par votre responsable).`,
            }
          : {
              ok: false,
              message:
                "Pas de réseau, et le téléphone n'a pas pu garder le pointage : pointez sur la borne ou prévenez votre responsable.",
            };
      }
      setStep(null);
      setResult(r);
      if (r.ok && navigator.onLine) router.refresh();
    });
  const kept = useStored(keptKey(userId));
  const waiting = kept ? readKept(keptKey(userId)).length : 0;
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    const list = readKept(keptKey(userId));
    // Minuterie et retour du réseau peuvent tomber ensemble : un seul envoi à la fois.
    if (!list.length || !navigator.onLine || flushing.current) return;
    flushing.current = true;
    try {
      const r = await phoneOfflineAction(list, userId);
      const gone = new Set([...r.done, ...r.rejected.map((x) => x.id)]);
      writeStored(keptKey(userId), JSON.stringify(readKept(keptKey(userId)).filter((x) => !gone.has(x.id))));
      if (r.rejected.length)
        setResult({ ok: false, message: `Pointage gardé hors ligne refusé : ${r.rejected[0]!.message}` });
      else if (r.done.length) {
        setResult({ ok: true, message: "Pointage gardé hors ligne envoyé : à valider par votre responsable." });
        router.refresh();
      }
    } catch {
      /* toujours sans réseau : on réessaiera */
    } finally {
      flushing.current = false;
    }
  }, [router, userId]);
  useEffect(() => {
    // Pointages gardés avant la v0.866 (file commune au téléphone) : repris une fois.
    const old = readKept(LEGACY);
    if (old.length) writeStored(keptKey(userId), JSON.stringify([...old, ...readKept(keptKey(userId))]));
    if (readStored(LEGACY) !== null) writeStored(LEGACY, null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- envoi des pointages gardés dès l'ouverture (système externe : réseau)
    void flush();
    window.addEventListener("online", flush);
    // Wi-Fi affiché mais sans internet : le téléphone n'annonce aucun retour du réseau, on réessaie donc chaque minute.
    const retry = setInterval(flush, 60_000);
    return () => {
      window.removeEventListener("online", flush);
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
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-tile border px-4 py-3 text-sm font-medium ${result.ok ? "border-success/25 bg-success/8 text-success" : "border-danger/25 bg-danger/8 text-danger"}`}
          data-phone-result={result.ok ? "ok" : "error"}
        >
          {result.message}
        </p>
      )}
      {step && (
        <p role="status" className="text-sm text-muted">
          {step}
        </p>
      )}
      {!result?.ok && next.length > 0 && (
        <SignaturePad name="signature" label="Signez pour pointer" onChange={setSignature} />
      )}
      {!result?.ok &&
        next.map((k) => (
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
      {!next.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </div>
  );
}
