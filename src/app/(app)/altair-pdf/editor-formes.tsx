"use client";
/** Ce que l'éditeur dessine sur la page : ajouts, zones de saisie, cadre de signature. */
import { useRef, useState, type Dispatch, type PointerEvent as RPointerEvent, type SetStateAction } from "react";
import { Trash2, type Type } from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Edit } from "@/lib/pdf-engine/annotate";
import type { PageField } from "@/lib/pdf-engine/form-fields";
import type { PageImage } from "@/lib/pdf-engine/page-objects";
import type { FontVerdict, TextLine } from "@/lib/pdf-engine/text-edit";
import { CSS, cssFont, lineKey } from "./editor-commun";

export function ItemAction({ label, Icon, onClick }: { label: string; Icon: typeof Type; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex h-11 items-center gap-1.5 px-3 text-sm text-fg hover:bg-surface-2 lg:h-9"
    >
      <Icon className="h-4 w-4" aria-hidden /> {label}
    </button>
  );
}

export function Shape({
  e,
  w,
  h,
  hidden,
  fill,
  url,
  from,
  fields,
  pageUrl,
}: {
  e: Edit;
  w: number;
  h: number;
  hidden?: boolean;
  fill?: string;
  /** Image envoyée. */
  url?: string;
  /** Place d'origine d'une image du document. */
  from?: PageImage;
  /** Les cadres du champ sur la page. */
  fields?: PageField[];
  pageUrl?: string;
}) {
  if (e.t === "champ") {
    if (hidden) return null;
    return (
      <>
        {fields?.map((field) => {
          const f = { x: field.x * w, y: field.y * h, width: field.w * w, height: field.h * h };
          const s = Math.max(6, Math.min(12, f.height * 0.65));
          return (
            <g key={`${f.x}:${f.y}`}>
              <rect {...f} fill="#fff" stroke="#cbd5e1" strokeWidth={0.6} />
              <text x={f.x + 2} y={f.y + Math.min(f.height * 0.75, s * 1.2)} fontSize={s} fill="#121727">
                {field.kind === "case" ? (e.v === field.on ? "✓" : "") : e.v}
              </text>
            </g>
          );
        })}
      </>
    );
  }
  if (e.t === "note") {
    if (hidden) return null;
    const [x, y] = [e.x * w, e.y * h];
    return (
      <g>
        <rect x={x + 1} y={y + 1} width={18} height={18} rx={2} fill={CSS[e.c]} stroke="#121727" strokeWidth={0.8} />
        <path d={`M${x + 5} ${y + 7}h10M${x + 5} ${y + 11}h10M${x + 5} ${y + 15}h6`} stroke="#121727" />
      </g>
    );
  }
  if (e.t === "image")
    return <image href={url} x={e.x * w} y={e.y * h} width={e.w * w} height={e.h * h} preserveAspectRatio="none" />;
  if (e.t === "image-doc") {
    // En attendant l'aperçu exact : l'ancienne place blanchie, l'image à la nouvelle.
    if (hidden || !from) return null;
    const to = { x: e.x * w, y: e.y * h, width: e.w * w, height: e.h * h };
    return (
      <g>
        <rect x={from.x * w} y={from.y * h} width={from.w * w} height={from.h * h} fill="#fff" />
        {!e.d && url && <image href={url} {...to} preserveAspectRatio="xMidYMid meet" />}
        {!e.d && !url && (
          <svg {...to} viewBox={`${from.x * w} ${from.y * h} ${from.w * w} ${from.h * h}`} preserveAspectRatio="none">
            <image href={pageUrl} width={w} height={h} preserveAspectRatio="none" />
          </svg>
        )}
      </g>
    );
  }
  if (e.t === "remplacer")
    return hidden ? null : (
      <g>
        <rect x={e.x * w - 0.6} y={e.y * h - 0.6} width={e.w * w + 1.2} height={e.h * h + 1.2} fill={fill ?? "#fff"} />
        <text
          x={e.x * w}
          y={e.y * h + e.h * h * 0.78}
          fontSize={e.s}
          fill={e.k}
          fontFamily={cssFont(e.f)}
          fontWeight={/bold|black|heavy|semibold/i.test(e.f) ? 700 : 400}
          fontStyle={/italic|oblique/i.test(e.f) ? "italic" : "normal"}
          style={{ whiteSpace: "pre" }}
        >
          {e.v}
        </text>
      </g>
    );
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

export function TextBox({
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
      onClick={(e) => e.stopPropagation()}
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

export function SignaturePad({
  strokes,
  setStrokes,
}: {
  strokes: [number, number][][];
  setStrokes: Dispatch<SetStateAction<[number, number][][]>>;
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
          if (!e.isPrimary || e.button !== 0) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drawing.current = true;
          const p = pt(e);
          setStrokes((l) => [...l, [p]]);
        }}
        onPointerMove={(e) => {
          if (!drawing.current || !e.isPrimary) return;
          const p = pt(e);
          // À partir du tracé le plus récent, pas de celui déjà à l'écran : un geste vif perdait des points (C11-191).
          setStrokes((l) => {
            const cur = l.at(-1);
            const last = cur?.at(-1);
            if (!cur || !last || Math.hypot(p[0] - last[0], p[1] - last[1]) <= 0.01) return l;
            return [...l.slice(0, -1), [...cur, p]];
          });
        }}
        onPointerUp={(e) => e.isPrimary && (drawing.current = false)}
        onPointerCancel={(e) => e.isPrimary && (drawing.current = false)}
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

/** Zone de saisie posée sur la ligne à corriger, à sa taille et dans sa couleur. Entrée valide, Échap annule. */
export function LineBox({
  line,
  value,
  scale,
  pageW,
  pageH,
  fill,
  onRewrite,
  onDone,
}: {
  line: TextLine;
  value: string;
  scale: number;
  pageW: number;
  pageH: number;
  fill: string;
  /** Vrai dès que la frappe change la ligne. */
  onRewrite: (changed: boolean) => void;
  onDone: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (text: string) => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };
  return (
    <input
      autoFocus
      value={v}
      onChange={(e) => {
        const next = e.target.value.slice(0, 500);
        setV(next);
        onRewrite(next !== value);
      }}
      onBlur={() => finish(v)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(value);
      }}
      aria-label="Texte de la ligne"
      data-pdf-linebox
      className="absolute border-0 p-0 outline outline-2 outline-accent"
      style={{
        left: `${line.x * 100}%`,
        top: `${line.y * 100}%`,
        minWidth: `${line.w * 100}%`,
        width: `${Math.max(line.w * pageW, v.length * line.size * 0.55) * scale + 8}px`,
        height: `${line.h * pageH * scale}px`,
        fontSize: `${line.size * scale}px`,
        lineHeight: 1,
        color: line.color,
        background: fill,
        fontFamily: cssFont(line.font),
        fontWeight: /bold|black|heavy|semibold/i.test(line.font) ? 700 : 400,
        fontStyle: /italic|oblique/i.test(line.font) ? "italic" : "normal",
      }}
    />
  );
}

/** Une ligne par correction qui ne sera pas dans la police exacte du PDF : dit avant d'enregistrer, jamais après. */
export function FontSummary({ edits, verdicts }: { edits: Edit[]; verdicts: Record<string, FontVerdict | string> }) {
  const items = edits
    .filter((e): e is Extract<Edit, { t: "remplacer" }> => e.t === "remplacer")
    .map((e) => ({ e, v: verdicts[lineKey(e.p, e)] }))
    .filter(({ v }) => v && (typeof v === "string" ? v !== "…" : v.mode !== "meme"));
  if (!items.length) return null;
  return (
    <Alert tone="warning" title="Police à vérifier avant d'enregistrer">
      <ul className="mt-1 space-y-0.5 text-sm">
        {items.map(({ e, v }) => (
          <li key={lineKey(e.p, e)}>
            « {e.v.slice(0, 40)} » :{" "}
            {typeof v === "string"
              ? v
              : `${v!.mode === "famille" ? "même famille, version complète" : "police proche"} ${v!.police}${
                  v!.mode !== "meme" && v!.manquantes.length
                    ? ` (lettre${v!.manquantes.length > 1 ? "s" : ""} absente${v!.manquantes.length > 1 ? "s" : ""} du PDF : ${v!.manquantes.join(" ")})`
                    : ""
                }`}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
