"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useRef, useState } from "react";
import { mouvements } from "@/lib/web/mouvements";
import { pageZoom } from "@/lib/web/page-zoom";

/**
 * Cadre de signature au doigt, au stylet ou à la souris (v0.101). Le tracé est recadré, réduit et envoyé en PNG
 * dans un champ caché `name` (data URL) ; champ vide tant que rien n'est tracé.
 */
export function SignaturePad({
  name,
  label = "Tracez votre signature",
  initial = null,
  onChange,
  canvasClassName = "h-36",
}: {
  name: string;
  label?: string;
  initial?: string | null;
  onChange?: (dataUrl: string) => void;
  canvasClassName?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  /** Doigt ou stylet qui signe : la paume posée sur la tablette ne tire plus de traits vers elle (C11-190). */
  const doigt = useRef<number | null>(null);
  const bounds = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [value, setValue] = useState("");
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current!;
    let width = 0;
    // Le cadre suit la largeur affichée. Téléphone tourné pour signer plus à l'aise : le trait tombait à côté du doigt et la
    // signature enregistrée était décalée. Un tracé déjà fait est gardé, réduit s'il ne tient plus.
    const fit = () => {
      const w = c.clientWidth,
        h = c.clientHeight;
      if (!w || !h || w === width) return;
      const ratio = window.devicePixelRatio || 1,
        old = bounds.current ? document.createElement("canvas") : null;
      if (old) {
        old.width = c.width;
        old.height = c.height;
        old.getContext("2d")!.drawImage(c, 0, 0);
      }
      const k = width ? Math.min(1, w / width) : 1,
        oldWidth = width;
      width = w;
      drawing.current = false;
      c.width = w * ratio;
      c.height = h * ratio;
      const g = c.getContext("2d")!;
      g.scale(ratio, ratio);
      g.lineWidth = 2.2;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = "#0b2a66";
      const b = bounds.current;
      if (old && b) {
        g.drawImage(old, 0, 0, oldWidth * k, ((old.height * oldWidth) / old.width) * k);
        bounds.current = { x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k };
      }
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(c);
    return () => seen.disconnect();
  }, []);

  const point = (e: { clientX: number; clientY: number }) => {
    const c = canvas.current!,
      r = c.getBoundingClientRect(),
      z = pageZoom(c);
    return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z };
  };
  const grow = (x: number, y: number) => {
    const b = bounds.current;
    bounds.current = b
      ? { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }
      : { x0: x, y0: y, x1: x, y1: y };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || (drawing.current && doigt.current !== e.pointerId && e.pointerType !== "pen")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    doigt.current = e.pointerId;
    const p = point(e),
      g = e.currentTarget.getContext("2d")!;
    g.beginPath();
    g.moveTo(p.x, p.y);
    grow(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || doigt.current !== e.pointerId) return;
    const g = e.currentTarget.getContext("2d")!;
    for (const m of mouvements(e.nativeEvent)) {
      const p = point(m);
      g.lineTo(p.x, p.y);
      grow(p.x, p.y);
    }
    g.stroke();
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || doigt.current !== e.pointerId) return;
    drawing.current = false;
    const b = bounds.current,
      c = canvas.current!;
    if (!b || Math.max(b.x1 - b.x0, b.y1 - b.y0) < 15) return;
    // Recadrage sur le tracé (marge 6 px), largeur ramenée à 400 px au plus : PNG léger.
    const ratio = c.width / c.clientWidth,
      m = 6;
    const sx = Math.max(0, (b.x0 - m) * ratio),
      sy = Math.max(0, (b.y0 - m) * ratio);
    const sw = Math.min(c.width - sx, (b.x1 - b.x0 + 2 * m) * ratio),
      sh = Math.min(c.height - sy, (b.y1 - b.y0 + 2 * m) * ratio);
    const k = Math.min(1, 400 / sw);
    const out = document.createElement("canvas");
    out.width = Math.max(40, Math.round(sw * k));
    out.height = Math.max(20, Math.round(sh * k));
    out.getContext("2d")!.drawImage(c, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
    const url = out.toDataURL("image/png");
    setValue(url);
    setEmpty(false);
    onChange?.(url);
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    bounds.current = null;
    setValue("");
    setEmpty(true);
    onChange?.("");
  };

  return (
    <div>
      {/* « Effacer » au-dessus du cadre : dessous, il touchait « Arrivée » et un doigt ganté perdait sa signature (tour 262). */}
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 py-1 text-sm font-medium">{label}</p>
        <button
          type="button"
          onClick={clear}
          className="-mr-2 min-h-11 min-w-11 shrink-0 px-2 text-xs text-muted underline hover:text-fg"
        >
          Effacer
        </button>
      </div>
      {initial && empty && (
        <p className="mb-1 text-xs text-muted">
          Signature enregistrée :{" "}
          <Img src={initial} alt="Signature enregistrée" className="inline h-8 rounded bg-white px-1 align-middle" />
        </p>
      )}
      <canvas
        ref={canvas}
        aria-label={label}
        role="img"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
        className={`${canvasClassName} w-full touch-none rounded-lg border border-dashed border-border bg-white`}
      />
      <p className="mt-1 text-xs text-muted">
        {empty ? "Signez dans le cadre avec le doigt, un stylet ou la souris." : "Signature tracée."}
      </p>
      <input type="hidden" name={name} value={value} />
    </div>
  );
}
