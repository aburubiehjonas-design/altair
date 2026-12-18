"use client";
import { useEffect, useRef, useState } from "react";
import { QrCode, X } from "lucide-react";
import { codeFromQr } from "@/app/tablette/qr-code";
import { cardCodeFromQr } from "@/lib/loyalty/card-qr";

/**
 * Lecture du QR code d'appairage avec l'appareil photo (v0.343) : dans les applications des stores, l'appareil photo du
 * téléphone ouvrirait le lien dans le navigateur et non dans l'application ; le QR code se lit donc ici. Le code lu remplit
 * le champ du formulaire et l'envoie. Sans caméra (refus, ordinateur), le code se tape à la main.
 * v0.573.2 (audit Marketing MK-09, avancé à la demande de Jonas) : aussi pour la carte de fidélité d'un client (`kind="carte"`), lue au comptoir dans ALTAIR
 * ou dans l'application MARKETING, où le personnel est connecté.
 */
export function QrScanner({
  inputId = "code",
  kind = "tablette",
  label = "Scanner le QR code",
}: {
  inputId?: string;
  kind?: "tablette" | "carte";
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d", { willReadFrequently: true });
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no-camera");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const { default: jsQR } = await import("jsqr");
        const tick = () => {
          if (stopped) return;
          if (g && v.videoWidth) {
            // Image réduite : plus rapide sur les petits téléphones, assez nette pour un QR code tenu devant l'écran.
            const scale = Math.min(1, 640 / v.videoWidth);
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            g.drawImage(v, 0, 0, canvas.width, canvas.height);
            const img = g.getImageData(0, 0, canvas.width, canvas.height);
            const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
            const code = hit ? (kind === "carte" ? cardCodeFromQr(hit.data) : codeFromQr(hit.data)) : null;
            if (code) {
              stopped = true;
              const form = holder.current?.closest("form");
              const input = form?.querySelector<HTMLInputElement>(`#${inputId}`);
              if (input) input.value = code;
              setOpen(false);
              form?.requestSubmit();
              return;
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch {
        if (!stopped) {
          setError("Appareil photo indisponible : autorisez-le dans les réglages du téléphone, ou tapez le code.");
          setOpen(false);
        }
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, inputId, kind]);

  return (
    <div ref={holder}>
      {open ? (
        <div className="relative overflow-hidden rounded-xl border border-border bg-black" data-qr-scanner="open">
          <video ref={video} playsInline muted className="aspect-square w-full object-cover" />
          <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-2xl border-4 border-white/85" />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Fermer l'appareil photo"
            className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-fg"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
          <p className="absolute inset-x-0 bottom-0 bg-black/55 px-3 py-2 text-center text-sm text-white">
            Placez le QR code dans le cadre
          </p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface text-base font-semibold text-fg shadow-xs hover:border-border-strong"
        >
          <QrCode className="h-5 w-5" aria-hidden />
          {label}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
