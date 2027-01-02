"use client";
import { useRef } from "react";
import { Printer, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { LABEL_FORMATS, type LabelFormat } from "@/lib/haccp/kitchen-labels";
import type { PrinterSettings } from "./printer";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

const SMOOTH_PRINT_IOS = "https://apps.apple.com/app/smooth-print/id1629559918";
const SMOOTH_PRINT_DOC = "https://support.brother.com/g/s/es/dev/en/specific/smooth_print/index.html";

/** Réglage de l'imprimante de CET appareil : mode d'impression, rouleau chargé, format par défaut. */
export function PrinterPanel({
  printer,
  onChange,
}: {
  printer: PrinterSettings;
  onChange: (p: Partial<PrinterSettings>) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opt = (on: boolean) =>
    cn(
      "w-full rounded-xl border p-3 text-left text-sm touch-manipulation",
      on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
    );
  return (
    <>
      <button
        type="button"
        onClick={() => ouvrirFenetre(ref.current)}
        data-printer-settings
        aria-label={
          printer.mode === "brother" ? "Brother directe, imprimante de cet appareil" : "Imprimante de cet appareil"
        }
        className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
      >
        <Printer className="h-5 w-5" aria-hidden />
        <span className="hidden sm:inline">{printer.mode === "brother" ? "Brother directe" : "Imprimante"}</span>
      </button>
      <dialog
        ref={ref}
        onCancel={surAnnulation}
        aria-label="Imprimante de cet appareil"
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
        onClick={(e) => {
          if (e.target === ref.current) fermerFenetre(ref.current);
        }}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">Imprimante de cet appareil</h2>
          <button
            type="button"
            onClick={() => fermerFenetre(ref.current)}
            aria-label="Fermer"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[min(75vh,calc(100dvh-7.5rem))] space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <div className="space-y-2" role="radiogroup" aria-label="Mode d'impression">
            <button
              type="button"
              role="radio"
              aria-checked={printer.mode === "brother"}
              onClick={() => onChange({ mode: "brother" })}
              className={opt(printer.mode === "brother")}
            >
              <span className="block font-semibold">Brother en direct (un geste)</span>
              <span className="block text-xs text-muted">
                Avec l&apos;application gratuite Brother Smooth Print. Brother QL-820NWB ou QL-1110NWB, en Wi-Fi ou
                Bluetooth.
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={printer.mode === "systeme"}
              onClick={() => onChange({ mode: "systeme" })}
              className={opt(printer.mode === "systeme")}
            >
              <span className="block font-semibold">Par le PDF (AirPrint, Android, ordinateur)</span>
              <span className="block text-xs text-muted">
                Le PDF s&apos;ouvre au format du rouleau, puis Partager → Imprimer. Marche sans application, avec deux
                gestes de plus.
              </span>
            </button>
          </div>

          <div>
            <p className="mb-1.5 text-meta font-medium">Rouleau dans l&apos;imprimante</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={printer.roll === "prdecoupe"}
                onClick={() => onChange({ roll: "prdecoupe" })}
                className={opt(printer.roll === "prdecoupe")}
              >
                Étiquettes prédécoupées
              </button>
              <button
                type="button"
                aria-pressed={printer.roll === "continu"}
                onClick={() => onChange({ roll: "continu" })}
                className={opt(printer.roll === "continu")}
              >
                Rouleau continu
              </button>
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-meta font-medium">Format par défaut</p>
            <div className="grid gap-2">
              {LABEL_FORMATS.map((f) => (
                <button
                  key={f.code}
                  type="button"
                  aria-pressed={printer.format === f.code}
                  onClick={() => onChange({ format: f.code as LabelFormat })}
                  className={opt(printer.format === f.code)}
                >
                  <span className="font-semibold">{f.label}</span>
                  <span className="block text-xs text-muted">Rouleau {f.roll}</span>
                </button>
              ))}
            </div>
          </div>

          <details className="rounded-xl border border-border p-3" open={printer.mode === "brother"}>
            <summary className="cursor-pointer font-semibold">Installer la Brother (une fois)</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-muted">
              <li>
                Branchez l&apos;imprimante, mettez le rouleau, puis reliez-la au Wi-Fi du restaurant (bouton Wi-Fi de
                l&apos;imprimante, ou appli Brother iPrint&amp;Label) ou en Bluetooth à la tablette.
              </li>
              <li>
                Sur la tablette, installez Brother Smooth Print&nbsp;:{" "}
                <a className="text-accent underline" href={SMOOTH_PRINT_IOS} target="_blank" rel="noopener noreferrer">
                  App Store
                </a>{" "}
                ; sur Android, l&apos;application se télécharge depuis la{" "}
                <a className="text-accent underline" href={SMOOTH_PRINT_DOC} target="_blank" rel="noopener noreferrer">
                  page Brother
                </a>
                .
              </li>
              <li>Ouvrez Smooth Print une fois et choisissez l&apos;imprimante.</li>
              <li>
                Ici, choisissez «&nbsp;Brother en direct&nbsp;» et le rouleau chargé, puis imprimez une étiquette
                d&apos;essai.
              </li>
            </ol>
            <p className="mt-2 text-xs text-muted">
              Sur iPad, l&apos;écran passe un instant sur Smooth Print pendant l&apos;impression&nbsp;; revenez à ALTAIR
              avec «&nbsp;◀&nbsp;» en haut à gauche. Si l&apos;impression directe ne part pas, repassez sur «&nbsp;Par
              le PDF&nbsp;»&nbsp;: ça marche toujours.
            </p>
          </details>
          <p className="text-xs text-muted">Ces réglages restent sur cet appareil seulement.</p>
        </div>
      </dialog>
    </>
  );
}
