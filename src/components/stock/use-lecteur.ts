"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { expandUpcE, normalizeBarcode } from "@/lib/stock/barcode";
import { useClientValue } from "@/lib/react/use-client-value";

export type EtatCamera = "off" | "on" | "unsupported" | "denied" | "busy";
export type Lampe = { track: MediaStreamTrack; on: boolean } | null;
type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string; format?: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/**
 * Lecteur de codes-barres (lot 2 Achats, A-18) : celui du navigateur (Chrome, Android), sinon la bibliothèque libre ZXing
 * (WebAssembly, MIT, servie par ALTAIR depuis /vendor) pour Safari sur iPhone et iPad. Chargée seulement à l'ouverture du scan.
 */
async function detectorCtor(): Promise<DetectorCtor | null> {
  const native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (native) return native;
  try {
    const m = await import("barcode-detector/ponyfill");
    m.setZXingModuleOverrides({
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + path,
    });
    return m.BarcodeDetector as unknown as DetectorCtor;
  } catch {
    return null;
  }
}

/** Pourquoi la caméra ne s'est pas ouverte : refusée, absente de l'appareil (ordinateur), ou prise par une autre appli. */
export function cameraRefusee(e: unknown): "denied" | "unsupported" | "busy" {
  const nom = e instanceof DOMException ? e.name : "";
  if (nom === "NotAllowedError") return "denied";
  return nom === "NotFoundError" || nom === "OverconstrainedError" ? "unsupported" : "busy";
}

/** Caméra du lecteur de codes-barres : ouverture, lecture en continu, lampe, et arrêt quand on ferme. */
export function useLecteur({
  open,
  input,
  carton,
  onCode,
}: {
  open: boolean;
  input: RefObject<HTMLInputElement | null>;
  carton: (raw: string) => boolean;
  onCode: (code: string) => void;
}) {
  const [cameraState, setCamera] = useState<EtatCamera>("off");
  const hasCamera = useClientValue(() => !!navigator.mediaDevices?.getUserMedia, true);
  const camera = open && !hasCamera ? "unsupported" : cameraState;
  /** Appli passée derrière une autre : le téléphone coupe l'image, elle restait figée au retour. */
  const [visible, setVisible] = useState(true);
  /** Lampe du téléphone, pour une réserve sombre ; null quand l'appareil ne la prête pas (iPhone). */
  const [lamp, setLamp] = useState<Lampe>(null);
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onCode, carton });
  useEffect(() => {
    cb.current = { onCode, carton };
  });

  useEffect(() => {
    if (!open) return;
    const seen = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      setVisible(true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !visible) return;
    if (!hasCamera) {
      input.current?.focus();
      return;
    }
    let stream: MediaStream | null = null,
      timer: ReturnType<typeof setTimeout> | null = null,
      stopped = false;
    (async () => {
      const Ctor = await detectorCtor();
      if (stopped) return;
      if (!Ctor) {
        setCamera("unsupported");
        input.current?.focus();
        return;
      }
      const detector = new Ctor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "itf", "code_128", "data_matrix"] });
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        // Fermé pendant la demande d'autorisation : la caméra s'allumait quand même, et restait allumée.
        if (stopped || !video.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.current.srcObject = stream;
        await video.current.play();
        if (stopped) return;
        setCamera("on");
        const track = stream.getVideoTracks()[0];
        const can = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        if (track && can?.torch) setLamp({ track, on: false });
        const tick = async () => {
          if (stopped || !video.current) return;
          try {
            const found = await detector.detect(video.current);
            // Fermé, ou code tapé, pendant la lecture de l'image : le même article était transmis une seconde fois.
            if (stopped) return;
            // Un carton porte souvent les deux : l'étiquette GS1 dit aussi le lot et la date.
            const logistique = found.filter((x) => x.format === "code_128" || x.format === "data_matrix");
            if (logistique.some((x) => cb.current.carton(x.rawValue))) {
              stopped = true;
              return;
            }
            const hit = found.find((x) => !logistique.includes(x));
            const raw = hit?.format === "upc_e" ? (expandUpcE(hit.rawValue) ?? hit.rawValue) : hit?.rawValue;
            if (raw) {
              try {
                const c = normalizeBarcode(raw);
                if (c) {
                  stopped = true;
                  cb.current.onCode(c);
                  return;
                }
              } catch {
                /* lecture partielle : on continue */
              }
            }
          } catch {
            /* image pas encore prête */
          }
          timer = setTimeout(tick, 250);
        };
        void tick();
      } catch (e) {
        if (stopped) return;
        setCamera(cameraRefusee(e));
        input.current?.focus();
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      setCamera("off");
      setLamp(null);
    };
  }, [open, visible, hasCamera, input]);

  const switchLamp = async () => {
    if (!lamp) return;
    const on = !lamp.on;
    try {
      await lamp.track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setLamp({ track: lamp.track, on });
    } catch {
      setLamp(null);
    }
  };

  return { video, camera, cameraState, lamp, switchLamp };
}
