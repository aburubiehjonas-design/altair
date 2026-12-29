"use client";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Img } from "@/components/ui/img";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

export interface ViewerDoc {
  src: string;
  label: string;
  /** PDF : le serveur rend chaque page en image (`&page=2`) ; la page suivante est demandée quand la précédente est là. */
  pdf?: boolean;
}
const PDF_PAGES = 10;

/** Un document en grand : la photo, ou les pages d'un PDF l'une sous l'autre. */
function Pages({ doc, zoom, onZoom }: { doc: ViewerDoc; zoom: boolean; onZoom: () => void }) {
  const [shown, setShown] = useState(1);
  const [last, setLast] = useState(doc.pdf ? PDF_PAGES : 1);
  if (last === 0)
    return (
      <p role="alert" className="m-auto max-w-xs p-6 text-center text-sm text-white">
        Cette photo n&apos;a pas pu être affichée. Vérifiez le réseau, puis rouvrez-la.
      </p>
    );
  return (
    <div className={zoom ? "w-[250%] shrink-0 sm:w-[180%]" : "m-auto w-full max-w-3xl"}>
      {Array.from({ length: Math.min(shown, last) }, (_, i) => (
        <Img
          key={i}
          src={doc.pdf ? `${doc.src}&page=${i + 1}` : doc.src}
          alt={i ? `${doc.label}, suite ${i + 1}` : doc.label}
          onClick={onZoom}
          onLoad={() => setShown((n) => Math.max(n, i + 2))}
          onError={() => setLast(i)}
          className={`mb-2 w-full bg-white ${zoom ? "" : "max-h-[calc(100dvh-6rem)] object-contain"}`}
        />
      ))}
    </div>
  );
}

/** La fenêtre noire, plein écran : `at` est la photo montrée, `null` quand elle est fermée. */
export function Visionneuse({
  docs,
  at,
  onAt,
}: {
  docs: ViewerDoc[];
  at: number | null;
  onAt: (at: number | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(false);
  const ouverte = at !== null;
  useEffect(() => {
    if (ouverte) ouvrirFenetre(ref.current);
  }, [ouverte]);
  const show = (i: number) => {
    onAt(i);
    setZoom(false);
  };
  const doc = at === null ? undefined : docs[at];
  const tool =
    "grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-30";
  return (
    <dialog
      ref={ref}
      onCancel={surAnnulation}
      aria-label={doc?.label ?? "Photo"}
      onClose={() => {
        setZoom(false);
        onAt(null);
      }}
      data-photo-viewer
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0 text-white"
    >
      {doc && (
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 px-3 pb-2 pt-[calc(var(--encoche-haut,env(safe-area-inset-top))+0.5rem)]">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{doc.label}</p>
            {docs.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Photo précédente"
                  disabled={at === 0}
                  onClick={() => show(at! - 1)}
                  className={tool}
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Photo suivante"
                  disabled={at === docs.length - 1}
                  onClick={() => show(at! + 1)}
                  className={tool}
                >
                  <ChevronRight className="h-5 w-5" aria-hidden />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={zoom ? "Réduire" : "Agrandir"}
              onClick={() => setZoom(!zoom)}
              className={tool}
            >
              {zoom ? <ZoomOut className="h-5 w-5" aria-hidden /> : <ZoomIn className="h-5 w-5" aria-hidden />}
            </button>
            <button type="button" aria-label="Fermer" onClick={() => fermerFenetre(ref.current)} className={tool}>
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 overflow-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            <Pages key={doc.src} doc={doc} zoom={zoom} onZoom={() => setZoom(!zoom)} />
          </div>
        </div>
      )}
    </dialog>
  );
}

/**
 * Photos ouvertes en grand sur place (bons de livraison, demandes d'avoir). Un lien « nouvel onglet » sort de l'application des
 * stores : Jonas ne pouvait revoir ses bons que sur le site (25/12). Le pincement est coupé dans les applications (`NoZoom`) :
 * toucher la photo l'agrandit.
 */
export function PhotoViewer({ docs, thumbClass }: { docs: ViewerDoc[]; thumbClass: string }) {
  const [at, setAt] = useState<number | null>(null);
  const [lost, setLost] = useState<number[]>([]);
  return (
    <>
      {docs.map((d, i) => (
        <button
          key={d.src}
          type="button"
          onClick={() => setAt(i)}
          aria-label={`Ouvrir ${d.label} en grand`}
          data-photo-open
          className={`relative block overflow-hidden rounded-xl border border-border bg-surface-2 text-xs font-semibold text-accent ${thumbClass}`}
        >
          {lost.includes(i) ? (
            <span className="grid h-full place-items-center p-2">Ouvrir</span>
          ) : (
            <Img
              src={d.pdf ? `${d.src}&page=1` : d.src}
              alt=""
              loading="lazy"
              onError={() => setLost((x) => [...x, i])}
              className="h-full w-full object-cover object-top"
            />
          )}
        </button>
      ))}
      <Visionneuse docs={docs} at={at} onAt={setAt} />
    </>
  );
}
