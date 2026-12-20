"use client";
/**
 * ALTAÏR PDF, outil « Modifier » (v0.683) : la page en grand, les ajouts posés à la souris ou au doigt. Les positions sont
 * gardées en fractions de la page affichée ; le serveur les dessine dans le PDF (src/lib/pdf-engine/annotate.ts).
 * Rien n'est envoyé tant que l'utilisateur n'a pas appuyé sur « Enregistrer le PDF ».
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Highlighter,
  LoaderCircle,
  PenLine,
  Signature,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import type { PageRender } from "@/lib/pdf-engine/preview";

type Mode = "texte" | "surligner" | "dessin" | "forme" | "signer" | "masquer";
const MODES: { mode: Mode; label: string; Icon: typeof Type }[] = [
  { mode: "texte", label: "Texte", Icon: Type },
  { mode: "surligner", label: "Surligner", Icon: Highlighter },
  { mode: "dessin", label: "Dessiner", Icon: PenLine },
  { mode: "forme", label: "Forme", Icon: Square },
  { mode: "signer", label: "Signer", Icon: Signature },
  { mode: "masquer", label: "Masquer", Icon: Eraser },
];
/** Mêmes couleurs que le serveur (EDIT_COLORS), en CSS. */
const CSS: Record<EditColor, string> = {
  noir: "#121727",
  bleu: "#0d3873",
  rouge: "#bf261f",
  vert: "#1a7340",
  jaune: "#ffd91a",
};
const HINT: Record<Mode, string> = {
  texte: "Touchez la page pour écrire.",
  surligner: "Glissez sur la ligne à surligner.",
  dessin: "Dessinez sur la page.",
  forme: "Glissez pour tracer un cadre.",
  signer: "Signez dans le cadre, puis touchez la page pour la placer.",
  masquer: "Glissez pour couvrir d'un rectangle blanc (le texte reste dessous : « Caviarder » le supprime).",
};

export const editLabel = (e: Edit) =>
  ({ texte: "Texte", surligner: "Surlignage", dessin: "Dessin", forme: "Cadre", masquer: "Masque" })[e.t] +
  `, page ${e.p}`;

export function PdfEditor({
  pages,
  thumbs,
  loadPage,
  edits,
  setEdits,
}: {
  pages: number;
  thumbs: string[];
  loadPage: (page: number) => Promise<PageRender | string>;
  edits: Edit[];
  setEdits: (fn: (cur: Edit[]) => Edit[]) => void;
}) {
  const [page, setPage] = useState(1);
  const [renders, setRenders] = useState<Record<number, PageRender>>({});
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("texte");
  const [color, setColor] = useState<EditColor>("noir");
  const [size, setSize] = useState(12);
  const [draft, setDraft] = useState<Edit | null>(null);
  const [typing, setTyping] = useState<number | null>(null);
  const [sig, setSig] = useState<[number, number][][]>([]);
  const [px, setPx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const r = renders[page];

  useEffect(() => {
    if (renders[page]) return;
    let live = true;
    void loadPage(page).then((res) => {
      if (!live) return;
      if (typeof res === "string") setError(res);
      else setRenders((c) => ({ ...c, [page]: res }));
    });
    return () => {
      live = false;
    };
  }, [page, renders, loadPage]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [r]);

  const at = (e: RPointerEvent): [number, number] => {
    const b = box.current!.getBoundingClientRect();
    const c = (v: number) => Math.min(1, Math.max(0, v));
    return [c((e.clientX - b.left) / b.width), c((e.clientY - b.top) / b.height)];
  };
  const rectOf = (a: [number, number], b: [number, number]) => ({
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.max(0.002, Math.abs(b[0] - a[0])),
    h: Math.max(0.002, Math.abs(b[1] - a[1])),
  });

  const down = (e: RPointerEvent) => {
    if (!r) return;
    const p = at(e);
    if (mode === "texte") {
      // Sans cela, le clic qui suit retire le focus de la zone de texte à peine ouverte (et elle se referme vide).
      e.preventDefault();
      setEdits((cur) => [...cur, { t: "texte", p: page, x: p[0], y: p[1], s: size, c: color, v: "" }]);
      setTyping(edits.length);
      return;
    }
    if (mode === "signer") {
      if (!sig.length) return;
      const w = 0.25;
      const h = w * 0.4 * (r.widthPt / r.heightPt);
      const x0 = Math.min(p[0], 1 - w);
      const y0 = Math.min(p[1], 1 - h);
      const pts = sig.map((s) => s.map(([sx, sy]) => [x0 + sx * w, y0 + sy * h] as [number, number]));
      setEdits((cur) => [...cur, { t: "dessin", p: page, c: color === "jaune" ? "bleu" : color, e: 1.5, pts }]);
      return;
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
    start.current = p;
    if (mode === "dessin") setDraft({ t: "dessin", p: page, c: color, e: 1.5, pts: [[p]] });
  };
  const move = (e: RPointerEvent) => {
    if (!start.current) return;
    const p = at(e);
    if (mode === "dessin" && draft?.t === "dessin") {
      const last = draft.pts[0]!.at(-1)!;
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.003) setDraft({ ...draft, pts: [[...draft.pts[0]!, p]] });
      return;
    }
    const b = rectOf(start.current, p);
    setDraft(
      mode === "masquer"
        ? { t: "masquer", p: page, ...b }
        : mode === "forme"
          ? { t: "forme", p: page, c: color, e: 2, ...b }
          : { t: "surligner", p: page, c: color === "noir" ? "jaune" : color, ...b },
    );
  };
  const up = () => {
    start.current = null;
    if (draft) setEdits((cur) => [...cur, draft]);
    setDraft(null);
  };

  const scale = r ? px / r.widthPt : 1;
  const shown = [...edits.map((e, i) => ({ e, i })), ...(draft ? [{ e: draft, i: -1 }] : [])].filter(
    ({ e }) => e.p === page,
  );

  return (
    <div className="space-y-3" data-pdf-editor>
      <div className="flex flex-wrap items-center gap-1 rounded-card border border-border bg-surface p-1.5">
        {MODES.map(({ mode: m, label, Icon }) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            aria-pressed={mode === m}
            data-pdf-mode={m}
            className={`inline-flex h-11 items-center gap-1.5 rounded-btn px-2.5 text-sm lg:h-9 ${mode === m ? "bg-accent-soft font-semibold text-accent" : "hover:bg-surface-2"}`}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-border" />
        {mode !== "masquer" &&
          (Object.keys(CSS) as EditColor[]).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Couleur ${c}`}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              className={`grid h-11 w-9 place-items-center lg:h-9`}
            >
              <span
                className={`h-6 w-6 rounded-full ${color === c ? "ring-2 ring-accent ring-offset-2" : "ring-1 ring-border"}`}
                style={{ background: CSS[c] }}
              />
            </button>
          ))}
        {mode === "texte" && (
          <label className="ml-1 flex items-center gap-1 text-sm text-muted">
            Taille
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="h-9 rounded-btn border border-border bg-surface px-1 text-fg"
            >
              {[8, 10, 12, 14, 18, 24, 32].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={() => setEdits((cur) => cur.slice(0, -1))}
          disabled={!edits.length}
          aria-label="Annuler le dernier ajout"
          className="ml-auto grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-9 lg:w-9"
        >
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="text-sm text-muted">{HINT[mode]}</p>
      {mode === "signer" && <SignaturePad strokes={sig} setStrokes={setSig} />}
      {error && <Alert tone="danger" title={error} />}

      <div className="flex gap-3">
        {pages > 1 && (
          <ol className="hidden max-h-[46rem] w-24 shrink-0 space-y-2 overflow-y-auto lg:block" aria-label="Pages">
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
              <li key={n}>
                <button
                  type="button"
                  onClick={() => setPage(n)}
                  aria-current={page === n}
                  className={`w-full rounded-btn bg-surface p-1 text-center text-xs ${page === n ? "ring-2 ring-accent" : "ring-1 ring-border"}`}
                >
                  {thumbs[n - 1] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur
                    <img src={thumbs[n - 1]} alt={`Page ${n}`} className="mx-auto h-28 w-auto object-contain" />
                  ) : (
                    <span className="grid h-28 place-items-center text-muted">Page {n}</span>
                  )}
                  <span className="num">{n}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="min-w-0 flex-1">
          {!r ? (
            <div className="grid h-96 place-items-center text-sm text-muted">
              <LoaderCircle className="h-5 w-5 animate-spin" aria-label="Page en cours d'affichage" />
            </div>
          ) : (
            <div
              ref={box}
              className="relative mx-auto w-full max-w-3xl touch-none select-none bg-white shadow-md"
              style={{ cursor: mode === "texte" ? "text" : "crosshair" }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              data-pdf-page={page}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- page rendue par le serveur en data: URL */}
              <img src={r.image} alt={`Page ${page}`} className="block w-full" draggable={false} />
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox={`0 0 ${r.widthPt} ${r.heightPt}`}
                aria-hidden
              >
                {shown.map(({ e, i }) => (
                  <Shape key={i} e={e} w={r.widthPt} h={r.heightPt} hidden={i === typing} />
                ))}
              </svg>
              {typing !== null && edits[typing]?.t === "texte" && edits[typing].p === page && (
                <TextBox
                  edit={edits[typing] as Extract<Edit, { t: "texte" }>}
                  scale={scale}
                  onChange={(v) =>
                    setEdits((cur) => cur.map((x, k) => (k === typing && x.t === "texte" ? { ...x, v } : x)))
                  }
                  onDone={() => {
                    setEdits((cur) => cur.filter((x, k) => !(k === typing && x.t === "texte" && !x.v.trim())));
                    setTyping(null);
                  }}
                />
              )}
            </div>
          )}
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-center gap-2 text-sm">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                aria-label="Page précédente"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </Button>
              <span className="num">
                Page {page} / {pages}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
                aria-label="Page suivante"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Shape({ e, w, h, hidden }: { e: Edit; w: number; h: number; hidden?: boolean }) {
  if (e.t === "texte")
    return hidden ? null : (
      <text
        x={e.x * w}
        y={e.y * h + e.s * 0.8}
        fontSize={e.s}
        fill={CSS[e.c]}
        fontFamily="Helvetica, Arial, sans-serif"
        style={{ whiteSpace: "pre" }}
      >
        {e.v.split("\n").map((line, i) => (
          <tspan key={i} x={e.x * w} dy={i ? e.s * 1.2 : 0}>
            {line}
          </tspan>
        ))}
      </text>
    );
  if (e.t === "dessin")
    return (
      <g stroke={CSS[e.c]} strokeWidth={e.e} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {e.pts.map((s, i) => (
          <polyline key={i} points={s.map(([x, y]) => `${x * w},${y * h}`).join(" ")} />
        ))}
      </g>
    );
  const b = { x: e.x * w, y: e.y * h, width: e.w * w, height: e.h * h };
  if (e.t === "surligner") return <rect {...b} fill={CSS[e.c]} opacity={0.35} />;
  if (e.t === "masquer") return <rect {...b} fill="#fff" stroke="#cbd5e1" strokeDasharray="4 3" strokeWidth={0.6} />;
  return <rect {...b} fill="none" stroke={CSS[e.c]} strokeWidth={e.e} />;
}

function TextBox({
  edit,
  scale,
  onChange,
  onDone,
}: {
  edit: Extract<Edit, { t: "texte" }>;
  scale: number;
  onChange: (v: string) => void;
  onDone: () => void;
}) {
  const lines = edit.v.split("\n");
  return (
    <textarea
      autoFocus
      value={edit.v}
      onChange={(e) => onChange(e.target.value.slice(0, 500))}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
      rows={lines.length}
      aria-label="Texte à ajouter"
      data-pdf-textbox
      className="absolute resize-none overflow-hidden border border-dashed border-accent bg-white/70 p-0 leading-[1.2] outline-none"
      style={{
        left: `${edit.x * 100}%`,
        top: `${edit.y * 100}%`,
        fontSize: `${edit.s * scale}px`,
        color: CSS[edit.c],
        fontFamily: "Helvetica, Arial, sans-serif",
        width: `${Math.max(8, ...lines.map((l) => l.length + 2)) * 0.55 * edit.s * scale}px`,
      }}
    />
  );
}

function SignaturePad({
  strokes,
  setStrokes,
}: {
  strokes: [number, number][][];
  setStrokes: (s: [number, number][][]) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const drawing = useRef(false);
  const W = 300,
    H = 120;
  const pt = (e: RPointerEvent): [number, number] => {
    const b = ref.current!.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
      Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
    ];
  };
  return (
    <div className="flex items-end gap-2">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-[120px] w-[300px] touch-none rounded-btn border border-dashed border-border-strong bg-white"
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drawing.current = true;
          setStrokes([...strokes, [pt(e)]]);
        }}
        onPointerMove={(e) => {
          if (!drawing.current || !strokes.length) return;
          const p = pt(e);
          const cur = strokes.at(-1)!;
          const last = cur.at(-1)!;
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.01) setStrokes([...strokes.slice(0, -1), [...cur, p]]);
        }}
        onPointerUp={() => (drawing.current = false)}
        aria-label="Cadre de signature"
        data-pdf-signature
      >
        {strokes.map((s, i) => (
          <polyline
            key={i}
            points={s.map(([x, y]) => `${x * W},${y * H}`).join(" ")}
            fill="none"
            stroke="#0d3873"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <Button type="button" variant="ghost" size="sm" onClick={() => setStrokes([])} disabled={!strokes.length}>
        <Trash2 className="h-4 w-4" aria-hidden /> Effacer
      </Button>
    </div>
  );
}
