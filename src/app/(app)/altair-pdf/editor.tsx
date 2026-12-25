"use client";
/**
 * ALTAÏR PDF, outil « Modifier » (v0.683) : la page en grand, les ajouts posés à la souris ou au doigt. Les positions sont
 * gardées en fractions de la page affichée ; le serveur les dessine dans le PDF (src/lib/pdf-engine/annotate.ts).
 * Rien n'est envoyé tant que l'utilisateur n'a pas appuyé sur « Enregistrer le PDF ».
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as RMouseEvent,
  type PointerEvent as RPointerEvent,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Highlighter,
  ImagePlus,
  ListChecks,
  LoaderCircle,
  MousePointer2,
  PenLine,
  Redo2,
  Signature,
  Square,
  StickyNote,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import type { PageField, PageImage } from "@/lib/pdf-engine/page-objects";
import type { PageRender } from "@/lib/pdf-engine/preview";
import type { FontVerdict, TextLine } from "@/lib/pdf-engine/text-edit";
import {
  boxOf,
  checkboxSize,
  fitEdit,
  isMovable,
  keepsRatio,
  nearestLine,
  newImageBox,
  type EditorImage,
  type ItemBox,
  type Movable,
} from "./editor-items";
import { FieldInput, Grab, NoteBox } from "./editor-overlays";
import type { EditHistory } from "./history";

type Mode =
  | "corriger"
  | "choisir"
  | "texte"
  | "image"
  | "note"
  | "champ"
  | "surligner"
  | "dessin"
  | "forme"
  | "signer"
  | "masquer";
const MODES: { mode: Mode; label: string; Icon: typeof Type }[] = [
  { mode: "corriger", label: "Modifier le texte", Icon: TextCursorInput },
  { mode: "choisir", label: "Déplacer", Icon: MousePointer2 },
  { mode: "champ", label: "Remplir", Icon: ListChecks },
  { mode: "texte", label: "Texte", Icon: Type },
  { mode: "image", label: "Image", Icon: ImagePlus },
  { mode: "signer", label: "Signer", Icon: Signature },
  { mode: "note", label: "Note", Icon: StickyNote },
  { mode: "surligner", label: "Surligner", Icon: Highlighter },
  { mode: "dessin", label: "Dessiner", Icon: PenLine },
  { mode: "forme", label: "Forme", Icon: Square },
  { mode: "masquer", label: "Masquer", Icon: Eraser },
];
/** Modes où le doigt trace sur la page ; dans les autres, il la fait défiler. */
const DRAWS = new Set<Mode>(["surligner", "dessin", "forme", "masquer"]);
const COLORED = new Set<Mode>(["texte", "note", "surligner", "dessin", "forme", "signer"]);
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
  choisir:
    "Touchez un ajout ou une image du document : glissez pour déplacer, tirez le rond pour changer la taille, ou retirez.",
  champ: "Ce document est un formulaire : remplissez les cadres bleus.",
  image: "Choisissez une image (JPEG, PNG ou WebP) : elle se pose au milieu de la page, puis vous la placez.",
  note: "Touchez la page pour poser une note, visible en ouvrant le PDF.",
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
    note: "Note",
    image: "Image",
    "image-doc": e.t === "image-doc" && e.d ? "Image retirée" : "Image modifiée",
    champ: "Champ",
  })[e.t] + `, page ${e.p}`;

export function PdfEditor({
  pages,
  thumbs,
  loadPage,
  history,
  images,
  addImage,
  imageAccept,
  saveButton,
  checkFont,
  previewEdits,
}: {
  pages: number;
  thumbs: string[];
  loadPage: (page: number) => Promise<PageRender | string>;
  history: EditHistory<Edit[]>;
  /** Images envoyées pour ce document : un ajout les désigne par leur rang. */
  images: EditorImage[];
  /** Envoie une image ; renvoie son rang et sa taille, ou un message. */
  addImage: (file: File) => Promise<{ i: number; image: EditorImage } | string>;
  /** Formats proposés au choix d'une image. */
  imageAccept: string;
  /** « Enregistrer », à portée de pouce sur téléphone (le grand bouton est tout en bas). */
  saveButton: ReactNode;
  /** Police qui écrira une ligne corrigée (demandée au serveur, montrée avant l'enregistrement). */
  checkFont: (line: TextLine, text: string) => Promise<FontVerdict | string>;
  /** Page rendue par le serveur avec ses lignes corrigées : exactement ce qui sera enregistré. */
  previewEdits: (page: number, edits: Edit[]) => Promise<{ image: string } | { error: string }>;
}) {
  const { value: edits, set: setEdits, undo, redo } = history;
  const [page, setPageRaw] = useState(1);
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
  /** Texte ou note en cours de frappe : n'entre dans les ajouts qu'une fois fini (`i` = ajout repris, sinon nouveau). */
  const [typing, setTyping] = useState<{ i: number | null; e: Typed } | null>(null);
  /** Ajout choisi (son rang) ou image du document (« doc:rang »). */
  const [picked, setPicked] = useState<number | string | null>(null);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** Téléphone : la liste des outils est repliée, seul celui qui sert est affiché. */
  const [toolsOpen, setToolsOpen] = useState(false);
  /** Image du document à remplacer par le prochain fichier choisi. */
  const replacing = useRef<{ k: number; box: ItemBox } | null>(null);
  const [sig, setSig] = useState<[number, number][][]>([]);
  const [px, setPx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const r = renders[page];
  const [exact, setExact] = useState<Record<number, { key: string; image?: string; error?: string }>>({});
  const fixes = edits.filter((e) => (e.t === "remplacer" || e.t === "image-doc") && e.p === page);
  const fixKey = fixes.length ? JSON.stringify(fixes) : "";
  const shot = exact[page];
  const exactImage = fixKey && shot?.key === fixKey ? shot.image : undefined;
  const setPage = (n: number) => {
    setPageRaw(n);
    setPicked(null);
    setTyping(null);
    setFixing(null);
  };
  const undoOnce = useCallback(() => {
    setPicked(null);
    undo();
  }, [undo]);
  const redoOnce = useCallback(() => {
    setPicked(null);
    redo();
  }, [redo]);

  // Ctrl+Z et Ctrl+Y (ou Maj+Ctrl+Z), sauf pendant la frappe : le navigateur s'en charge alors dans la zone de texte.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) redoOnce();
      else undoOnce();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [undoOnce, redoOnce]);

  // Aperçu exact : la page est redessinée par le serveur (même code que l'enregistrement) après chaque correction.
  // Une seule demande par état de la page ; la réponse n'est gardée que si la page n'a pas changé entre-temps.
  const asked = useRef<Record<number, string>>({});
  useEffect(() => {
    if (!fixKey || asked.current[page] === fixKey) return;
    const t = setTimeout(() => {
      asked.current[page] = fixKey;
      void previewEdits(page, JSON.parse(fixKey) as Edit[]).then((res) =>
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
      else {
        setRenders((c) => ({ ...c, [page]: res }));
        // Un formulaire s'ouvre prêt à remplir.
        if (page === 1 && res.fields.length) setMode((m) => (m === "corriger" ? "champ" : m));
      }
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

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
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

  /** Le toucher qui ferme une zone de texte ne doit pas en ouvrir une autre. */
  const closing = useRef(false);
  const place = (e: RMouseEvent) => {
    if (!r || closing.current) return;
    const p = at(e);
    if (mode === "choisir") setPicked(null);
    if (mode === "corriger") {
      const near = nearestLine(r.lines, p, r, 14 / scale);
      if (near) fixStart(near);
    }
    if (mode === "texte")
      setTyping({ i: null, e: { t: "texte", p: page, x: p[0], y: p[1], s: size, c: color, v: "" } });
    if (mode === "note") {
      const b = boxOf({ t: "note", p: page, x: 0, y: 0, c: "jaune", v: "" }, r, measure);
      const [x, y] = [Math.min(p[0], 1 - b.w), Math.min(p[1], 1 - b.h)];
      setTyping({ i: null, e: { t: "note", p: page, x, y, c: color === "noir" ? "jaune" : color, v: "" } });
    }
    if (mode === "signer" && sig.length) {
      const w = 0.25;
      const h = w * 0.4 * (r.widthPt / r.heightPt);
      const x0 = Math.min(p[0], 1 - w);
      const y0 = Math.min(p[1], 1 - h);
      const pts = sig.map((s) => s.map(([sx, sy]) => [x0 + sx * w, y0 + sy * h] as [number, number]));
      add({ t: "dessin", p: page, c: color === "jaune" ? "bleu" : color, e: 1.5, pts });
    }
  };
  const fixStart = (l: TextLine) => {
    const k = lineKey(page, l);
    if (!fills[k] && img.current) setFills((c) => ({ ...c, [k]: sampleFill(img.current!, l) }));
    setFixing(l);
  };
  /** Ajoute et choisit aussitôt, pour placer ou agrandir. */
  const add = (e: Edit) => {
    setEdits((cur) => [...cur, e]);
    setPicked(edits.length);
    setMode("choisir");
  };
  const replaceAt = (i: number, e: Edit, tag?: string) => setEdits((cur) => cur.map((x, k) => (k === i ? e : x)), tag);
  const removeAt = (i: number) => {
    setPicked(null);
    setEdits((cur) => cur.filter((_, k) => k !== i));
  };
  const doneTyping = () => {
    if (!typing) return;
    const { i, e } = typing;
    setTyping(null);
    if (!e.v.trim()) {
      if (i !== null) removeAt(i);
    } else if (i === null) setEdits((cur) => [...cur, e]);
    else if (edits[i] !== e) replaceAt(i, e);
  };

  const onImage = async (file: File | undefined) => {
    const target = replacing.current;
    replacing.current = null;
    if (!file || !r) return;
    setSending(true);
    setError(null);
    const got = await addImage(file);
    setSending(false);
    if (typeof got === "string") return setError(got);
    if (target) changeDoc(target.k, { ...target.box }, { i: got.i });
    else add({ t: "image", p: page, i: got.i, ...newImageBox(got.image, r) });
  };

  type DocEdit = Extract<Edit, { t: "image-doc" }>;
  const docEdit = (k: number) => edits.find((e): e is DocEdit => e.t === "image-doc" && e.p === page && e.k === k);
  /** Image du document déplacée, remplacée ou retirée : un seul ajout par image. */
  const changeDoc = (k: number, box: ItemBox, more: { i?: number; d?: true } = {}, tag?: string) => {
    const { i, d } = { i: docEdit(k)?.i, ...more } as { i?: number; d?: true };
    const next: Edit = { t: "image-doc", p: page, k, ...(i !== undefined ? { i } : {}), ...(d ? { d } : {}), ...box };
    setEdits((cur) => [...cur.filter((e) => !(e.t === "image-doc" && e.p === page && e.k === k)), next], tag);
  };
  const fieldValue = (f: PageField) => {
    const e = edits.find((x) => x.t === "champ" && x.n === f.name);
    return e?.t === "champ" ? e.v : f.value;
  };
  const fill = (f: PageField, v: string) =>
    setEdits((cur) => {
      const rest = cur.filter((x) => !(x.t === "champ" && x.n === f.name));
      return v === f.value ? rest : [...rest, { t: "champ", p: page, n: f.name, v }];
    }, `champ:${f.name}`);

  const down = (e: RPointerEvent) => {
    closing.current = typing !== null || fixing !== null;
    if (!r || !DRAWS.has(mode)) return;
    const p = at(e);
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

  const current = MODES.find((m) => m.mode === mode)!;
  const scale = r ? px / r.widthPt : 1;
  const pickedEdit = typeof picked === "number" ? edits[picked] : undefined;
  const tint = pickedEdit && "c" in pickedEdit ? pickedEdit.c : null;
  const hasFields = Object.values(renders).some((x) => x.fields.length);
  const shown = [...edits.map((e, i) => ({ e, i })), ...(draft ? [{ e: draft, i: -1 }] : [])].filter(
    ({ e }) => e.p === page,
  );

  return (
    <div className="space-y-3" data-pdf-editor>
      <div className="rounded-card border border-border bg-surface p-1.5 max-xl:sticky max-xl:top-[calc(4.25rem+env(safe-area-inset-top))] couche:max-lg:top-2 max-xl:z-10 max-xl:shadow-sm">
        <div
          id="pdf-editor-tools"
          className={`gap-1 max-md:absolute max-md:-inset-x-px max-md:top-full max-md:mt-1 max-md:rounded-card max-md:border max-md:border-border max-md:bg-surface max-md:p-1.5 max-md:shadow-lg md:flex md:flex-wrap md:pb-1 ${toolsOpen ? "grid grid-cols-3" : "hidden"}`}
          onKeyDown={(e) => e.key === "Escape" && setToolsOpen(false)}
          role="toolbar"
          aria-label="Outils de l'éditeur"
        >
          {MODES.filter((m) => m.mode !== "champ" || hasFields).map(({ mode: m, label, Icon }) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setToolsOpen(false);
                if (m !== "choisir") setPicked(null);
                if (m === "image") {
                  replacing.current = null;
                  picker.current?.click();
                }
              }}
              aria-pressed={mode === m}
              data-pdf-mode={m}
              className={`inline-flex items-center gap-1.5 rounded-btn text-sm max-md:min-h-14 max-md:flex-col max-md:justify-center max-md:p-1 max-md:text-center max-md:text-xs md:h-11 md:whitespace-nowrap md:px-2.5 lg:h-10 ${mode === m ? "bg-accent-soft font-semibold text-accent" : "hover:bg-surface-2"}`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
            </button>
          ))}
        </div>
        <input
          ref={picker}
          type="file"
          accept={imageAccept}
          className="sr-only"
          tabIndex={-1}
          aria-label="Choisir une image"
          data-pdf-image
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            void onImage(file);
          }}
        />
        <div className="flex flex-wrap items-center gap-1 border-border md:border-t md:pt-1">
          <button
            type="button"
            onClick={() => setToolsOpen((o) => !o)}
            aria-expanded={toolsOpen}
            aria-controls="pdf-editor-tools"
            data-pdf-tools
            className="inline-flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-btn bg-accent-soft px-2.5 text-sm font-semibold text-accent md:hidden"
          >
            <current.Icon className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">
              <span className="sr-only">Outil : </span>
              {current.label}
            </span>
            <ChevronDown
              className={`ml-auto h-4 w-4 shrink-0 transition ${toolsOpen ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>
          <span className="md:order-last md:ml-auto xl:hidden">{saveButton}</span>
          <span className="basis-full md:hidden" aria-hidden />
          <button
            type="button"
            onClick={undoOnce}
            disabled={!history.canUndo}
            aria-label="Annuler"
            title="Annuler (Ctrl+Z)"
            data-pdf-undo
            className={iconButton}
          >
            <Undo2 className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={redoOnce}
            disabled={!history.canRedo}
            aria-label="Rétablir"
            title="Rétablir (Ctrl+Y)"
            data-pdf-redo
            className={iconButton}
          >
            <Redo2 className="h-4 w-4" aria-hidden />
          </button>
          {(COLORED.has(mode) || tint) && (
            <span className="flex max-lg:order-last max-lg:w-full">
              {(Object.keys(CSS) as EditColor[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Couleur ${c}`}
                  aria-pressed={(tint ?? color) === c}
                  onClick={() => {
                    setColor(c);
                    if (tint && typeof picked === "number") replaceAt(picked, { ...pickedEdit, c } as Edit);
                  }}
                  className="grid h-11 w-11 place-items-center lg:h-9 lg:w-9"
                >
                  <span
                    className={`h-6 w-6 rounded-full ${(tint ?? color) === c ? "ring-2 ring-accent ring-offset-2" : "ring-1 ring-border"}`}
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
            </span>
          )}
          <span className="flex items-center xl:ml-auto">
            <button
              type="button"
              onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)]!)}
              disabled={zoom === ZOOMS[0]}
              aria-label="Réduire la page"
              className={iconButton}
            >
              <ZoomOut className="h-4 w-4" aria-hidden />
            </button>
            <span className="num w-14 whitespace-nowrap max-sm:sr-only text-center text-sm text-muted">
              {Math.round(zoom * 100)} %
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)]!)}
              disabled={zoom === ZOOMS.at(-1)}
              aria-label="Agrandir la page"
              data-pdf-zoom
              className={iconButton}
            >
              <ZoomIn className="h-4 w-4" aria-hidden />
            </button>
          </span>
        </div>
      </div>
      <p className="text-sm text-muted">{HINT[mode]}</p>
      {mode === "corriger" && r && !r.lines.length && (
        <Alert
          tone="warning"
          title={
            r.sideways
              ? "Le texte de cette page est affiché couché : passez d'abord par « Pivoter », puis corrigez-le ici."
              : "Aucune ligne de texte sur cette page : c'est sans doute une image (scan). Passez d'abord par « Rendre un scan cherchable », ou ajoutez du texte par-dessus."
          }
        />
      )}
      <FontSummary edits={edits} verdicts={verdicts} />
      {fixKey && shot?.key === fixKey && shot.error && (
        <Alert tone="warning" title={`Aperçu exact indisponible : ${shot.error} Le PDF enregistré reste contrôlé.`} />
      )}
      {mode === "signer" && <SignaturePad strokes={sig} setStrokes={setSig} />}
      {mode === "image" && (
        <Button type="button" variant="secondary" disabled={sending} onClick={() => picker.current?.click()}>
          <ImagePlus className="h-4 w-4" aria-hidden /> Choisir une image
        </Button>
      )}
      {sending && (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Envoi de l&apos;image…
        </p>
      )}
      {error && <Alert tone="danger" title={error} />}

      <div className="flex gap-3">
        {pages > 1 && (
          <ol className="hidden max-h-184 w-24 shrink-0 space-y-2 overflow-y-auto lg:block" aria-label="Pages">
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
                  className="absolute right-2 top-2 z-1 inline-flex items-center gap-1 rounded-btn bg-surface/90 px-2 py-1 text-xs text-muted shadow-sm"
                  role="status"
                >
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Aperçu exact…
                </span>
              )}
              <div className="max-h-[80vh] overflow-auto" data-pdf-scroll>
                <div
                  ref={box}
                  className={`relative mx-auto select-none bg-white shadow-md ${DRAWS.has(mode) ? "touch-none" : ""} ${zoom === 1 ? "w-full max-w-3xl" : ""}`}
                  style={{
                    cursor:
                      DRAWS.has(mode) || mode === "signer" || mode === "note"
                        ? "crosshair"
                        : mode === "texte"
                          ? "text"
                          : "default",
                    width: zoom === 1 ? undefined : `${zoom * 48}rem`,
                  }}
                  onPointerDown={down}
                  onPointerMove={move}
                  onPointerUp={up}
                  onClick={place}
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
                          (typing !== null && i === typing.i) ||
                          ((e.t === "remplacer" || e.t === "image-doc") && !!exactImage) ||
                          (e.t === "champ" && mode === "champ") ||
                          (e.t === "remplacer" && fixing !== null && lineKey(e.p, e) === lineKey(page, fixing))
                        }
                        fill={e.t === "remplacer" ? fills[lineKey(e.p, e)] : undefined}
                        url={"i" in e && e.i !== undefined ? images[e.i]?.url : undefined}
                        from={e.t === "image-doc" ? r.images.find((m) => m.k === e.k) : undefined}
                        field={e.t === "champ" ? r.fields.find((f) => f.name === e.n) : undefined}
                        pageUrl={r.image}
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
                            onClick={(ev) => {
                              ev.stopPropagation();
                              fixStart(l);
                            }}
                            aria-label={`Corriger « ${l.text} »`}
                            data-pdf-line
                            className={`absolute min-h-0 min-w-0 outline-1 outline-offset-1 hover:outline max-lg:pointer-events-none hover:outline-accent ${fixed && !exactImage ? "outline outline-accent/60" : "outline-dashed outline-transparent"}`}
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
                  {mode === "champ" &&
                    r.fields.map((f) => (
                      <FieldInput
                        key={`${f.name}:${f.x}:${f.y}`}
                        field={f}
                        value={fieldValue(f)}
                        scale={scale}
                        pageH={r.heightPt}
                        touch={checkboxSize(f, r.fields, r) * scale}
                        onChange={(v) => fill(f, v)}
                      />
                    ))}
                  {mode === "choisir" &&
                    // Les plus grandes dessous : une petite image posée sur un fond reste saisissable.
                    [...r.images]
                      .sort((a, b) => b.w * b.h - a.w * a.h)
                      .map((m) => {
                        const e = docEdit(m.k);
                        if (e?.d) return null;
                        const id = `doc:${m.k}`;
                        const box = { x: (e ?? m).x, y: (e ?? m).y, w: (e ?? m).w, h: (e ?? m).h };
                        return (
                          <Grab
                            key={id}
                            box={box}
                            label="Image du document"
                            selected={picked === id}
                            // Un fond de page ne part pas sous le doigt : il faut d'abord le choisir.
                            pinned={m.w * m.h > 0.6}
                            resizable
                            ratio
                            onSelect={() => setPicked(id)}
                            onChange={(to, nudge) => changeDoc(m.k, to, {}, nudge ? `doc:${page}:${m.k}` : undefined)}
                            onRemove={() => {
                              setPicked(null);
                              changeDoc(m.k, box, { d: true });
                            }}
                          >
                            <ItemAction
                              label="Remplacer"
                              Icon={ImagePlus}
                              onClick={() => {
                                replacing.current = { k: m.k, box };
                                picker.current?.click();
                              }}
                            />
                            <ItemAction
                              label="Retirer"
                              Icon={Trash2}
                              onClick={() => {
                                setPicked(null);
                                changeDoc(m.k, box, { d: true });
                              }}
                            />
                          </Grab>
                        );
                      })}
                  {mode === "choisir" &&
                    edits.map((e, i) => {
                      if (e.p !== page || !isMovable(e) || e.t === "image-doc" || typing?.i === i) return null;
                      const box = boxOf(e, r, measure);
                      const open =
                        e.t === "texte" || e.t === "note"
                          ? () => {
                              setPicked(null);
                              setTyping({ i, e });
                            }
                          : undefined;
                      return (
                        <Grab
                          key={i}
                          box={box}
                          label={editLabel(e)}
                          selected={picked === i}
                          resizable={e.t !== "note"}
                          ratio={keepsRatio(e)}
                          onSelect={() => setPicked(i)}
                          onChange={(to, nudge) => replaceAt(i, fitEdit(e, box, to), nudge ? `place:${i}` : undefined)}
                          onRemove={() => removeAt(i)}
                          onOpen={open}
                        >
                          {open && <ItemAction label="Écrire" Icon={PenLine} onClick={open} />}
                          <ItemAction label="Retirer" Icon={Trash2} onClick={() => removeAt(i)} />
                        </Grab>
                      );
                    })}
                  {typing?.e.t === "texte" && (
                    <TextBox
                      edit={typing.e}
                      scale={scale}
                      onChange={(v) => setTyping((c) => c && { ...c, e: { ...c.e, v } })}
                      onDone={doneTyping}
                    />
                  )}
                  {typing?.e.t === "note" && (
                    <NoteBox
                      x={typing.e.x}
                      y={typing.e.y}
                      value={typing.e.v}
                      onChange={(v) => setTyping((c) => c && { ...c, e: { ...c.e, v } })}
                      onDone={doneTyping}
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

type Typed = Extract<Movable, { t: "texte" | "note" }>;
const iconButton =
  "grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10";

/** Largeur d'une ligne en Helvetica, taille 1 (même police que le PDF enregistré). */
function measure(line: string): number {
  const g = (measure.canvas ??= document.createElement("canvas")).getContext("2d");
  if (!g) return line.length * 0.55;
  g.font = "100px Helvetica, Arial, sans-serif";
  return g.measureText(line).width / 100;
}
measure.canvas = undefined as HTMLCanvasElement | undefined;

function ItemAction({ label, Icon, onClick }: { label: string; Icon: typeof Type; onClick: () => void }) {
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

function Shape({
  e,
  w,
  h,
  hidden,
  fill,
  url,
  from,
  field,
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
  field?: PageField;
  pageUrl?: string;
}) {
  if (e.t === "champ") {
    if (hidden || !field) return null;
    const f = { x: field.x * w, y: field.y * h, width: field.w * w, height: field.h * h };
    const s = Math.max(6, Math.min(12, f.height * 0.65));
    const v = field.kind === "case" ? (e.v ? "✓" : "") : e.v;
    return (
      <g>
        <rect {...f} fill="#fff" stroke="#cbd5e1" strokeWidth={0.6} />
        <text x={f.x + 2} y={f.y + Math.min(f.height * 0.75, s * 1.2)} fontSize={s} fill="#121727">
          {v}
        </text>
      </g>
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
