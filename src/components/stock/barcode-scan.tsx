"use client";
import { useEffect, useRef, useState } from "react";
import { useClientValue } from "@/lib/react/use-client-value";
import { Flashlight, ScanBarcode, X } from "lucide-react";
import { BarcodeError, expandUpcE, normalizeBarcode } from "@/lib/stock/barcode";
import { lireGs1, type Gs1 } from "@/lib/stock/gs1";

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

/**
 * Lecture d'un code-barres : caméra du téléphone (lecteur du navigateur, sinon ZXing sur iPhone et iPad),
 * sinon saisie du code ou douchette (qui tape les chiffres puis Entrée). Le code est vérifié (clé GS1) avant d'être transmis.
 */
export function BarcodeScan({
  onCode,
  onGs1,
  label = "Scanner un code-barres",
}: {
  onCode: (code: string) => void;
  /** Étiquette d'un carton (produit, date limite, lot). Sans lui, seul le code du produit est transmis à `onCode`. */
  onGs1?: (lu: Gs1) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [cameraState, setCamera] = useState<"off" | "on" | "unsupported" | "denied" | "busy">("off");
  const hasCamera = useClientValue(() => !!navigator.mediaDevices?.getUserMedia, true);
  const camera = open && !hasCamera ? "unsupported" : cameraState;
  /** Appli passée derrière une autre : le téléphone coupe l'image, elle restait figée au retour. */
  const [visible, setVisible] = useState(true);
  /** Lampe du téléphone, pour une réserve sombre ; null quand l'appareil ne la prête pas (iPhone). */
  const [lamp, setLamp] = useState<{ track: MediaStreamTrack; on: boolean } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Transmet l'étiquette de carton lue ; faux si ce n'en est pas une, ou si l'écran n'a que faire d'un lot seul. */
  const carton = (raw: string) => {
    const lu = lireGs1(raw);
    if (!lu || (!onGs1 && !lu.gtin)) return false;
    setOpen(false);
    if (onGs1) onGs1(lu);
    else onCode(lu.gtin!);
    return true;
  };
  const cb = useRef({ onCode, carton });
  useEffect(() => {
    cb.current = { onCode, carton };
  });

  const submit = (raw: string) => {
    if (carton(raw)) {
      setError(null);
      setTyped("");
      return;
    }
    try {
      const code = normalizeBarcode(raw);
      if (!code) {
        setError("Saisissez ou scannez un code.");
        return;
      }
      setError(null);
      setTyped("");
      setOpen(false);
      onCode(code);
    } catch (e) {
      setError(e instanceof BarcodeError ? e.message : "Code illisible.");
    }
  };

  useEffect(() => {
    if (!open) return;
    const seen = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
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
                  setOpen(false);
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
        setCamera(e instanceof DOMException && e.name === "NotAllowedError" ? "denied" : "busy");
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
  }, [open, visible, hasCamera]);

  // L'image s'ouvrait en partie sous la barre du bas : le cadre à viser doit se voir en entier.
  useEffect(() => {
    if (cameraState === "on") panel.current?.scrollIntoView({ block: "center" });
  }, [cameraState]);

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

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setError(null);
          setVisible(true);
          setOpen(true);
        }}
        data-barcode-open
        className="inline-flex h-11 shrink-0 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 touch-manipulation lg:h-10"
      >
        <ScanBarcode className="h-4 w-4" aria-hidden /> {label}
      </button>
    );
  return (
    <div
      ref={panel}
      className="w-full min-w-0 max-w-lg space-y-3 rounded-2xl border border-accent/40 bg-surface-2/60 p-4"
      data-barcode-panel
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-body font-semibold text-fg">{label}</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Fermer"
          className="grid h-10 w-9 place-items-center rounded-btn text-muted hover:bg-surface-3 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <video
        ref={video}
        muted
        playsInline
        className={camera === "on" ? "aspect-video w-full rounded-xl bg-coal object-cover" : "hidden"}
      />
      {camera === "on" && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">Placez le code-barres dans le cadre : il est lu tout seul.</p>
          {lamp && (
            <button
              type="button"
              onClick={() => void switchLamp()}
              aria-pressed={lamp.on}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs"
              data-barcode-lamp
            >
              <Flashlight className="h-4 w-4" aria-hidden /> {lamp.on ? "Éteindre" : "Lampe"}
            </button>
          )}
        </div>
      )}
      {camera === "unsupported" && (
        <p className="text-xs text-muted">
          La caméra ne lit pas les codes sur cet appareil : tapez les chiffres sous le code-barres, ou utilisez une
          douchette.
        </p>
      )}
      {camera === "denied" && (
        <p className="text-xs text-warning">
          Caméra refusée : autorisez-la pour ALTAIR dans les réglages du téléphone, ou tapez les chiffres sous le
          code-barres.
        </p>
      )}
      {camera === "busy" && (
        <p className="text-xs text-warning">
          La caméra ne répond pas (une autre appli l&apos;utilise peut-être) : fermez puis rouvrez le lecteur, ou tapez
          les chiffres sous le code-barres.
        </p>
      )}
      <div className="flex gap-2">
        <input
          ref={input}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit(typed);
            }
          }}
          inputMode="numeric"
          autoComplete="off"
          aria-label="Code-barres"
          placeholder="Ex. 3017620422003"
          data-barcode-input
          className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-base text-fg shadow-xs placeholder:text-muted lg:h-10 lg:text-sm"
        />
        <button
          type="button"
          onClick={() => submit(typed)}
          className="h-11 shrink-0 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
        >
          OK
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
