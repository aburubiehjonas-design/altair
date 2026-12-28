"use client";
/**
 * Emplacement de la signature et du tampon (v0.286, maquette validée le 08/12) : on glisse la signature et le tampon dans la
 * zone « Pour la Société », puis un clic sur « Signer et tamponner ». Les décalages partent en points PDF (sigDx, sigDy,
 * stampDx, stampDy) et sont bornés côté PDF (±120 en largeur, ±40 en hauteur).
 */
import { Img } from "@/components/ui/img";
import { useRef, useState } from "react";
import { pageZoom } from "@/lib/web/page-zoom";

export type EmployerMarksPreview = {
  signature: string | null;
  stamp: string | null;
  initials: string;
  employeeInitials: string;
};

/** Largeur de la zone en pixels ↔ demi-largeur utile d'une page A4 (233 points). */
const ZONE_W = 300,
  PT_PER_PX = 233 / ZONE_W,
  MAX_X = 120,
  MAX_Y = 40;
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

function Draggable({
  label,
  pos,
  onMove,
  children,
  testId,
}: {
  label: string;
  pos: { x: number; y: number };
  onMove: (p: { x: number; y: number }) => void;
  children: React.ReactNode;
  testId: string;
}) {
  const start = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  return (
    <div
      data-drag={testId}
      role="button"
      tabIndex={0}
      aria-label={`${label} : glisser pour déplacer (flèches du clavier aussi)`}
      className="absolute cursor-grab touch-none select-none rounded-md border-2 border-dashed border-accent bg-white/40 active:cursor-grabbing"
      style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        // Bouton lâché hors de la fenêtre ou clic droit : l'image ne reste pas collée au curseur (C11-190).
        if (!e.buttons) start.current = null;
        else if (s) {
          const z = pageZoom(e.currentTarget);
          onMove({ x: s.x + (e.clientX - s.px) / z, y: s.y + (e.clientY - s.py) / z });
        }
      }}
      onPointerUp={() => {
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 3;
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (d) {
          e.preventDefault();
          onMove({ x: pos.x + d[0]!, y: pos.y + d[1]! });
        }
      }}
    >
      <span className="absolute -top-5 left-0 whitespace-nowrap rounded bg-accent px-1.5 text-xs font-semibold leading-4 text-white">
        {label} · déplaçable
      </span>
      {children}
    </div>
  );
}

export function SignPlacement({ marks, today }: { marks: EmployerMarksPreview; today: string }) {
  // Positions en pixels dans la zone ; l'origine est l'emplacement par défaut du PDF.
  const [sig, setSig] = useState({ x: 0, y: 0 });
  const [st, setSt] = useState({ x: 0, y: 0 });
  const [useStamp, setUseStamp] = useState(true);
  const limit = (p: { x: number; y: number }) => ({
    x: clamp(p.x, MAX_X / PT_PER_PX),
    y: clamp(p.y, MAX_Y / PT_PER_PX),
  });
  // Écran : y vers le bas ; PDF : y vers le haut.
  const pt = (p: { x: number; y: number }) => ({ dx: Math.round(p.x * PT_PER_PX), dy: Math.round(-p.y * PT_PER_PX) });
  const s = pt(sig),
    t = pt(st);
  if (!marks.signature && !marks.stamp) return null;
  return (
    <fieldset className="rounded-2xl border border-border p-3" data-sign-placement>
      <legend className="px-1 text-sm font-medium text-fg">Signature et tampon</legend>
      <p className="mb-6 text-xs text-muted">
        Glissez la signature et le tampon où vous voulez, puis « Signer et tamponner ».
      </p>
      <div
        className="relative mx-auto h-[170px] overflow-hidden rounded-xl border border-border bg-white px-3 pt-2 text-xs text-fg"
        style={{ maxWidth: ZONE_W * 2 + 24 }}
      >
        <div className="grid grid-cols-2 gap-6">
          <div>
            <p className="font-bold">Pour la Société</p>
            <div className="relative mt-6 h-[60px]" style={{ width: ZONE_W }}>
              {marks.signature && (
                <Draggable label="Signature" pos={sig} onMove={(p) => setSig(limit(p))} testId="signature">
                  <Img
                    src={marks.signature}
                    alt=""
                    className="h-[50px] max-w-[150px] object-contain"
                    draggable={false}
                  />
                </Draggable>
              )}
              {marks.stamp && useStamp && (
                <div className="absolute" style={{ left: 120 / PT_PER_PX }}>
                  <Draggable label="Tampon" pos={st} onMove={(p) => setSt(limit(p))} testId="tampon">
                    <Img
                      src={marks.stamp}
                      alt=""
                      className="max-h-[70px] max-w-[110px] object-contain opacity-90"
                      draggable={false}
                    />
                  </Draggable>
                </div>
              )}
            </div>
            {marks.signature && (
              <p className="mt-2 text-xs text-muted">
                Signé le {today.split("-").reverse().join("/")} à hh:mm:ss (heure de Paris)
              </p>
            )}
          </div>
          <div>
            <p className="font-bold">Le Salarié</p>
          </div>
        </div>
        {marks.initials && (
          <p className="absolute bottom-1.5 right-3 text-xs font-bold">
            Paraphes : {[marks.initials, marks.employeeInitials].filter(Boolean).join(" · ")} (contrats et avenants)
          </p>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
        {marks.stamp && (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={useStamp} onChange={(e) => setUseStamp(e.target.checked)} data-use-stamp />{" "}
            Apposer le tampon
          </label>
        )}
        <button
          type="button"
          className="text-muted underline"
          onClick={() => {
            setSig({ x: 0, y: 0 });
            setSt({ x: 0, y: 0 });
          }}
        >
          Remettre à la place prévue
        </button>
      </div>
      <input type="hidden" name="sigDx" value={s.dx} />
      <input type="hidden" name="sigDy" value={s.dy} />
      <input type="hidden" name="stampDx" value={t.dx} />
      <input type="hidden" name="stampDy" value={t.dy} />
      <input type="hidden" name="noStamp" value={useStamp ? "" : "1"} />
    </fieldset>
  );
}
