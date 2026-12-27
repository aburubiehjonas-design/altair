"use client";
/** AltairPDF, « Lire » : le document page après page, chargé à mesure du défilement (rien n'est modifié ni gardé). */
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { pageZoom } from "@/lib/web/page-zoom";
import type { PageRender } from "@/lib/pdf-engine/preview";

const ZOOMS = [0.6, 0.8, 1, 1.5, 2, 3];
const iconButton =
  "grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10";

export function PdfReader({
  pages,
  loadPage,
}: {
  pages: number;
  loadPage: (page: number) => Promise<PageRender | string>;
}) {
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  /** Numéro en cours de frappe : vide ou incomplet, il ne fait pas bouger le document. */
  const [typed, setTyped] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const go = (n: number) => {
    const page = box.current?.querySelector<HTMLElement>(`[data-pdf-read="${n}"]`);
    // Positions lues à l'écran : `offsetTop` ne part pas du même repère selon les réglages de la page.
    // Le défilement se compte avant la réduction de l'ordinateur : sans la division, la page 10 demandée ouvrait la 9.
    const el = box.current;
    if (page && el)
      el.scrollBy({ top: (page.getBoundingClientRect().top - el.getBoundingClientRect().top) / pageZoom(el) - 8 });
  };
  const at = ZOOMS.indexOf(zoom);
  return (
    <div data-pdf-reader>
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-card border border-border bg-surface p-1.5 text-sm">
        <label className="flex items-center gap-2 pl-2">
          Page
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={pages}
            value={typed ?? current}
            onChange={(e) => {
              setTyped(e.target.value);
              const n = Math.min(pages, Math.floor(Number(e.target.value)));
              if (!(n >= 1)) return;
              setCurrent(n);
              go(n);
            }}
            onBlur={() => setTyped(null)}
            className="num h-10 w-16 rounded-btn border border-border bg-surface px-2 text-center"
          />
          <span className="num whitespace-nowrap text-muted">sur {pages}</span>
        </label>
        <span className="ml-auto flex items-center">
          <button
            type="button"
            className={iconButton}
            aria-label="Réduire"
            disabled={at === 0}
            onClick={() => setZoom(ZOOMS[at - 1]!)}
          >
            <ZoomOut className="h-4 w-4" aria-hidden />
          </button>
          <span className="num w-14 whitespace-nowrap text-center text-muted">{Math.round(zoom * 100)} %</span>
          <button
            type="button"
            className={iconButton}
            aria-label="Agrandir"
            disabled={at === ZOOMS.length - 1}
            onClick={() => setZoom(ZOOMS[at + 1]!)}
          >
            <ZoomIn className="h-4 w-4" aria-hidden />
          </button>
        </span>
      </div>
      <div
        ref={box}
        tabIndex={0}
        role="region"
        aria-label="Pages du document"
        className="max-h-[80vh] space-y-3 overflow-auto rounded-card bg-surface-2 p-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          const line = el.getBoundingClientRect().top + (el.clientHeight * pageZoom(el)) / 3;
          const seen = [...el.querySelectorAll("[data-pdf-read]")].filter((x) => x.getBoundingClientRect().top <= line);
          setCurrent(seen.length || 1);
        }}
      >
        {Array.from({ length: pages }, (_, i) => (
          <ReaderPage key={i} n={i + 1} zoom={zoom} loadPage={loadPage} />
        ))}
      </div>
    </div>
  );
}

function ReaderPage({
  n,
  zoom,
  loadPage,
}: {
  n: number;
  zoom: number;
  loadPage: (page: number) => Promise<PageRender | string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [r, setR] = useState<PageRender | string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || r) return;
    let live = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        void loadPage(n).then((res) => live && setR(res));
      },
      { rootMargin: "600px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [n, r, loadPage]);
  const page = r && typeof r !== "string" ? r : null;
  return (
    <div
      ref={ref}
      data-pdf-read={n}
      className="mx-auto grid place-items-center bg-white text-sm text-muted shadow-sm"
      style={{
        width: `min(${zoom * 100}%, ${zoom * 56}rem)`,
        aspectRatio: page ? `${page.widthPt} / ${page.heightPt}` : "210 / 297",
      }}
    >
      {page ? (
        // eslint-disable-next-line @next/next/no-img-element -- page rendue par le serveur en data: URL
        <img src={page.image} alt={`Page ${n}`} className="block h-full w-full" />
      ) : typeof r === "string" ? (
        <div className="space-y-3 p-4 text-center">
          <p className="text-danger">
            Page {n} : {r}
          </p>
          <Button type="button" variant="secondary" onClick={() => setR(null)}>
            Réessayer
          </Button>
        </div>
      ) : (
        <LoaderCircle className="h-5 w-5 animate-spin" aria-label={`Page ${n} en cours d'affichage`} />
      )}
    </div>
  );
}
