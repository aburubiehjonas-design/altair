"use client";
/** Rafale : l'appareil photo et la galerie. */
import { type Rafale } from "./rafale-photos";

const camera = (
  <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

export function PriseDePhotos({ rafale }: { rafale: Rafale }) {
  const { shots, preparing, saving, full, add } = rafale;
  const tile =
    "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation";
  const off = preparing || saving || full;
  return (
    <>
      {/* H-08 : l'appareil photo d'abord, le moment ensuite (réception par défaut). */}
      <input
        id="tr-burst"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
        data-burst-camera
      />
      <input
        id="tr-burst-gallery"
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
        data-burst-gallery
      />
      {!full && (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
          <label htmlFor="tr-burst" className={`${tile} h-28 ${off ? "opacity-60" : ""}`}>
            {camera}
            <span className="text-base font-semibold">
              {preparing ? "Préparation…" : shots.length ? "Photo suivante" : "Photographier"}
            </span>
          </label>
          <label htmlFor="tr-burst-gallery" className={`${tile} h-28 ${off ? "opacity-60" : ""}`}>
            <span className="text-2xl leading-none" aria-hidden>
              ＋
            </span>
            <span className="text-sm font-semibold">Galerie</span>
          </label>
        </div>
      )}
    </>
  );
}
