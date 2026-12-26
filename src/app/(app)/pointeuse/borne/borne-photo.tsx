"use client";
/** La photo du pointage : caméra gardée ouverte et compte à rebours. */

import { useCallback, useEffect, useRef, useState } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { useClientValue } from "@/lib/react/use-client-value";
import { Camera } from "lucide-react";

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
export function PhotoStep({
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
