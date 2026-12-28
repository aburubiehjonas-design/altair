"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useLecteur, type EtatCamera, type Lampe } from "@/components/stock/use-lecteur";
import { Flashlight, ScanBarcode, X } from "lucide-react";
import { BarcodeError, normalizeBarcode } from "@/lib/stock/barcode";
import { lireGs1, type Gs1 } from "@/lib/stock/gs1";

/** Image de la caméra et lampe, ou l'explication quand elle ne sert pas. */
function Camera({
  video,
  camera,
  lamp,
  switchLamp,
}: {
  video: RefObject<HTMLVideoElement | null>;
  camera: EtatCamera;
  lamp: Lampe;
  switchLamp: () => void;
}) {
  return (
    <>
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
              onClick={switchLamp}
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
    </>
  );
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
  const { video, camera, cameraState, lamp, switchLamp } = useLecteur({
    open,
    input,
    carton,
    onCode: (c) => {
      setOpen(false);
      onCode(c);
    },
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

  // L'image s'ouvrait en partie sous la barre du bas : le cadre à viser doit se voir en entier.
  useEffect(() => {
    if (cameraState === "on") panel.current?.scrollIntoView({ block: "center" });
  }, [cameraState]);

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setError(null);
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
      <Camera video={video} camera={camera} lamp={lamp} switchLamp={() => void switchLamp()} />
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
