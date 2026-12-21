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
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import type { PageRender } from "@/lib/pdf-engine/preview";
import type { FontVerdict, TextLine } from "@/lib/pdf-engine/text-edit";

type Mode = "corriger" | "texte" | "surligner" | "dessin" | "forme" | "signer" | "masquer";
const MODES: { mode: Mode; label: string; Icon: typeof Type }[] = [
  { mode: "corriger", label: "Modifier le texte", Icon: TextCursorInput },
  { mode: "texte", label: "Ajouter du texte", Icon: Type },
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
  corriger:
    "Touchez une ligne du PDF pour la corriger : elle est réécrite à la même place, dans la police du document, sur le fond d'origine.",
  texte: "Touchez la page pour écrire.",
  surligner: "Glissez sur la ligne à surligner.",
  dessin: "Dessinez sur la page.",
  forme: "Glissez pour tracer un cadre.",
  signer: "Signez dans le cadre, puis touchez la page pour la placer.",
  masquer: "Glissez pour couvrir d'un rectangle blanc (le texte reste dessous : « Caviarder » le supprime).",
};

export const editLabel = (e: Edit) =>
  ({
    texte: "Texte",
    surligner: "Surlignage",
    dessin: "Dessin",
    forme: "Cadre",
    masquer: "Masque",
    remplacer: "Texte corrigé",
  })[e.t] + `, page ${e.p}`;

export function PdfEditor({
  pages,
  thumbs,
  loadPage,
  edits,
  setEdits,
  checkFont,
  previewEdits,
}: {
  pages: number;
  thumbs: string[];
  loadPage: (page: number) => Promise<PageRender | string>;
  edits: Edit[];
  setEdits: (fn: (cur: Edit[]) => Edit[]) => void;
  /** Police qui écrira une ligne corrigée (demandée au serveur, montrée avant l'enregistrement). */
  checkFont: (line: TextLine, text: string) => Promise<FontVerdict | string>;
  /** Page rendue par le serveur avec ses lignes corrigées : exactement ce qui sera enregistré. */
  previewEdits: (page: number, modifs: string) => Promise<{ image: string } | { error: string }>;
}) {
  const [page, setPage] = useState(1);
  const [renders, setRenders] = useState<Record<number, PageRender>>({});
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("corriger");
  const [fixing, setFixing] = useState<TextLine | null>(null);
  const [zoom, setZoom] = useState(1);
  const [verdicts, setVerdicts] = useState<Record<string, FontVerdict | string>>({});
  const [fills, setFills] = useState<Record<string, string>>({});
  const img = useRef<HTMLImageElement>(null);
  const [color, setColor] = useState<EditColor>("noir");
  const [size, setSize] = useState(12);
  const [draft, setDraft] = useState<Edit | null>(null);
  const [typing, setTyping] = useState<number | null>(null);
  const [sig, setSig] = useState<[number, number][][]>([]);
  const [px, setPx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const r = renders[page];
  const [exact, setExact] = useState<Record<number, { key: string; image?: string; error?: string }>>({});
  const fixes = edits.filter((e) => e.t === "remplacer" && e.p === page);
  const fixKey = fixes.length ? JSON.stringify(fixes) : "";
  const shot = exact[page];
  const exactImage = fixKey && shot?.key === fixKey ? shot.image : undefined;

  // Aperçu exact : la page est redessinée par le serveur (même code que l'enregistrement) après chaque correction.
  // Une seule demande par état de la page ; la réponse n'est gardée que si la page n'a pas changé entre-temps.
  const asked = useRef<Record<number, string>>({});
  useEffect(() => {
    if (!fixKey || asked.current[page] === fixKey) return;
    const t = setTimeout(() => {
      asked.current[page] = fixKey;
      void previewEdits(page, fixKey).then((res) =>
        setExact((c) => (asked.current[page] === fixKey ? { ...c, [page]: { key: fixKey, ...res } } : c)),
      );
    }, 350);
    return () => clearTimeout(t);
  }, [page, fixKey, previewEdits]);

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
    if (!r || mode === "corriger") return;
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

  /** Ligne corrigée : ajoutée, mise à jour, ou retirée si le texte redevient celui d'origine. */
  const fixLine = (l: TextLine, v: string) => {
    const k = lineKey(page, l);
    const text = v.replace(/\s+/g, " ").trim();
    setEdits((cur) => {
      const rest = cur.filter((x) => !(x.t === "remplacer" && lineKey(x.p, x) === k));
      if (text === l.text) return rest;
      return [
        ...rest,
        {
          t: "remplacer",
          p: page,
          x: l.x,
          y: l.y,
          w: l.w,
          h: l.h,
          v: text,
          o: l.text,
          f: l.font,
          s: l.size,
          k: l.color,
          a: l.align ?? "g",
        },
      ];
    });
    if (text === l.text) return;
    setVerdicts((c) => ({ ...c, [k]: "…" }));
    void checkFont(l, text).then((v) => setVerdicts((c) => ({ ...c, [k]: v })));
  };
  const fixedOn = (l: TextLine) =>
    edits.find(
      (x): x is Extract<Edit, { t: "remplacer" }> => x.t === "remplacer" && lineKey(x.p, x) === lineKey(page, l),
    );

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
            className={`inline-flex h-11 items-center gap-1.5 rounded-btn px-2.5 text-sm lg:h-10 ${mode === m ? "bg-accent-soft font-semibold text-accent" : "hover:bg-surface-2"}`}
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
              className="h-10 rounded-btn border border-border bg-surface px-1 text-fg"
            >
              {[8, 10, 12, 14, 18, 24, 32].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="ml-auto flex items-center">
          <button
            type="button"
            onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)]!)}
            disabled={zoom === ZOOMS[0]}
            aria-label="Réduire la page"
            className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10"
          >
            <ZoomOut className="h-4 w-4" aria-hidden />
          </button>
          <span className="num w-12 text-center text-sm text-muted">{Math.round(zoom * 100)} %</span>
          <button
            type="button"
            onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)]!)}
            disabled={zoom === ZOOMS.at(-1)}
            aria-label="Agrandir la page"
            data-pdf-zoom
            className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10"
          >
            <ZoomIn className="h-4 w-4" aria-hidden />
          </button>
        </span>
        <button
          type="button"
          onClick={() => setEdits((cur) => cur.slice(0, -1))}
          disabled={!edits.length}
          aria-label="Annuler le dernier ajout"
          className=" grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10"
        >
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="text-sm text-muted">{HINT[mode]}</p>
      {mode === "corriger" && r && !r.lines.length && (
        <Alert
          tone="warning"
          title="Aucune ligne de texte sur cette page : c'est sans doute une image (scan). Passez d'abord par « Rendre un scan cherchable », ou ajoutez du texte par-dessus."
        />
      )}
      <FontSummary edits={edits} verdicts={verdicts} />
      {fixKey && shot?.key === fixKey && shot.error && (
        <Alert tone="warning" title={`Aperçu exact indisponible : ${shot.error} Le PDF enregistré reste contrôlé.`} />
      )}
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
            <div className="relative">
              {fixKey && !exactImage && !(shot?.key === fixKey && shot.error) && (
                <span
                  className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-btn bg-surface/90 px-2 py-1 text-xs text-muted shadow-sm"
                  role="status"
                >
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Aperçu exact…
                </span>
              )}
              <div className="max-h-[80vh] overflow-auto" data-pdf-scroll>
                <div
                  ref={box}
                  className={`relative mx-auto touch-none select-none bg-white shadow-md ${zoom === 1 ? "w-full max-w-3xl" : ""}`}
                  style={{
                    cursor: mode === "texte" ? "text" : "crosshair",
                    width: zoom === 1 ? undefined : `${zoom * 48}rem`,
                  }}
                  onPointerDown={down}
                  onPointerMove={move}
                  onPointerUp={up}
                  data-pdf-page={page}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- page rendue par le serveur en data: URL */}
                  <img
                    ref={img}
                    src={exactImage ?? r.image}
                    alt={`Page ${page}`}
                    className="block w-full"
                    draggable={false}
                    data-pdf-exact={exactImage ? "" : undefined}
                  />
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox={`0 0 ${r.widthPt} ${r.heightPt}`}
                    aria-hidden
                  >
                    {shown.map(({ e, i }) => (
                      <Shape
                        key={i}
                        e={e}
                        w={r.widthPt}
                        h={r.heightPt}
                        hidden={
                          i === typing ||
                          (e.t === "remplacer" && !!exactImage) ||
                          (e.t === "remplacer" && fixing !== null && lineKey(e.p, e) === lineKey(page, fixing))
                        }
                        fill={e.t === "remplacer" ? fills[lineKey(e.p, e)] : undefined}
                      />
                    ))}
                  </svg>
                  {mode === "corriger" &&
                    r.lines.map((l) => {
                      const k = lineKey(page, l);
                      const fixed = fixedOn(l);
                      return (
                        <div key={k}>
                          <button
                            type="button"
                            onPointerDown={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                              if (!fills[k] && img.current)
                                setFills((c) => ({ ...c, [k]: sampleFill(img.current!, l) }));
                              setFixing(l);
                            }}
                            aria-label={`Corriger « ${l.text} »`}
                            data-pdf-line
                            className={`absolute outline-1 outline-offset-1 hover:outline hover:outline-accent ${fixed && !exactImage ? "outline outline-accent/60" : "outline-dashed outline-transparent"}`}
                            style={{
                              left: `${l.x * 100}%`,
                              top: `${l.y * 100}%`,
                              width: `${l.w * 100}%`,
                              height: `${l.h * 100}%`,
                            }}
                          />
                        </div>
                      );
                    })}
                  {fixing && (
                    <LineBox
                      line={fixing}
                      value={fixedOn(fixing)?.v ?? fixing.text}
                      scale={scale}
                      pageW={r.widthPt}
                      pageH={r.heightPt}
                      fill={fills[lineKey(page, fixing)] ?? "#ffffff"}
                      onDone={(v) => {
                        fixLine(fixing, v);
                        setFixing(null);
                      }}
                    />
                  )}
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
              </div>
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

function Shape({ e, w, h, hidden, fill }: { e: Edit; w: number; h: number; hidden?: boolean; fill?: string }) {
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

const ZOOMS = [1, 1.5, 2, 3];

const lineKey = (p: number, l: { x: number; y: number }) => `${p}:${l.x.toFixed(4)}:${l.y.toFixed(4)}`;

/** Famille CSS la plus proche pour l'aperçu (le PDF, lui, garde la vraie police). */
function cssFont(name: string): string {
  const fam = name
    .replace(/^[A-Z]{6}\+/, "")
    .split("-")[0]!
    .replace(/([a-z])([A-Z])/g, "$1 $2");
  const serif =
    /serif|times|garamond|georgia|playfair|lora|baskerville|didot|bodoni|roman/i.test(name) && !/sans/i.test(name);
  return `"${fam}", ${serif ? "Georgia, 'Times New Roman', serif" : "Helvetica, Arial, sans-serif"}`;
}

/** Couleur du fond juste à gauche de la ligne, lue sur l'image de la page (aperçu seulement). */
function sampleFill(img: HTMLImageElement, l: TextLine): string {
  try {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return "#ffffff";
    g.drawImage(img, 0, 0);
    const x = Math.max(0, Math.floor(l.x * c.width) - 3);
    const y = Math.min(c.height - 1, Math.floor((l.y + l.h / 2) * c.height));
    const [r, gr, b] = g.getImageData(x, y, 1, 1).data;
    return `rgb(${r}, ${gr}, ${b})`;
  } catch {
    return "#ffffff";
  }
}

/** Zone de saisie posée sur la ligne à corriger, à sa taille et dans sa couleur. Entrée valide, Échap annule. */
function LineBox({
  line,
  value,
  scale,
  pageW,
  pageH,
  fill,
  onDone,
}: {
  line: TextLine;
  value: string;
  scale: number;
  pageW: number;
  pageH: number;
  fill: string;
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
      onChange={(e) => setV(e.target.value.slice(0, 500))}
      onBlur={() => finish(v)}
      onPointerDown={(e) => e.stopPropagation()}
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
function FontSummary({ edits, verdicts }: { edits: Edit[]; verdicts: Record<string, FontVerdict | string> }) {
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
