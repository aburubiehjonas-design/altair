"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLatest } from "@/lib/react/use-latest";
import { useChanged } from "@/lib/react/use-changed";
import { useRouter } from "next/navigation";
import { Copy, Minus, Plus, Redo2, RotateCcw, RotateCw, Save, Trash2, Undo2 } from "lucide-react";
import {
  ITEM_LIMITS,
  TABLE_SHAPES,
  ZONE_COLORS,
  boundingBox,
  capacity,
  defaultItem,
  duplicateLabels,
  insideRoom,
  kindLabel,
  nextTableLabel,
  normRotation,
  overlappingTables,
  snap,
  type FloorKind,
  type TableShape,
} from "@/lib/floor/rules";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { FloorCanvas, type CanvasItem } from "../floor-canvas";
import { saveLayoutAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

type Drag = { mode: "move" | "resize" | "rotate"; key: string; dx: number; dy: number; pushed: boolean };
type Doc = { name: string; widthCm: number; heightCm: number; items: CanvasItem[] };

const PALETTE: { kind: FloorKind; shape?: TableShape; label: string }[] = [
  { kind: "table", shape: "round", label: "Table ronde" },
  { kind: "table", shape: "square", label: "Table carrée" },
  { kind: "table", shape: "rect", label: "Table rectangulaire" },
  { kind: "wall", label: "Mur" },
  { kind: "bar", label: "Bar" },
  { kind: "door", label: "Porte" },
  { kind: "window", label: "Fenêtre" },
  { kind: "pillar", label: "Pilier" },
  { kind: "plant", label: "Plante" },
  { kind: "zone", label: "Zone" },
  { kind: "text", label: "Texte" },
];

function PaletteIcon({ kind, shape }: { kind: FloorKind; shape?: TableShape }) {
  const c = "h-6 w-6";
  if (kind === "table")
    return (
      <svg viewBox="0 0 24 24" className={c} aria-hidden>
        {shape === "round" ? (
          <circle cx={12} cy={12} r={7} className="fill-surface-3 stroke-current" strokeWidth={2} />
        ) : (
          <rect
            x={shape === "rect" ? 2 : 5}
            y={shape === "rect" ? 7 : 5}
            width={shape === "rect" ? 20 : 14}
            height={shape === "rect" ? 10 : 14}
            rx={2}
            className="fill-surface-3 stroke-current"
            strokeWidth={2}
          />
        )}
      </svg>
    );
  const map: Partial<Record<FloorKind, React.ReactNode>> = {
    wall: <rect x={2} y={10} width={20} height={4} className="fill-current" />,
    bar: <rect x={2} y={8} width={20} height={8} rx={2} className="fill-surface-3 stroke-current" strokeWidth={2} />,
    door: (
      <>
        <line x1={4} y1={20} x2={4} y2={6} className="stroke-current" strokeWidth={2} />
        <path
          d="M4 6 A14 14 0 0 1 18 20"
          className="fill-none stroke-current"
          strokeWidth={1.5}
          strokeDasharray="2 2"
        />
      </>
    ),
    window: <rect x={2} y={10} width={20} height={4} className="fill-info/30 stroke-info" strokeWidth={1.5} />,
    pillar: <rect x={8} y={8} width={8} height={8} className="fill-current" />,
    plant: <circle cx={12} cy={12} r={7} className="fill-success/40 stroke-success" strokeWidth={2} />,
    zone: (
      <rect
        x={3}
        y={4}
        width={18}
        height={16}
        rx={3}
        className="fill-none stroke-current"
        strokeWidth={2}
        strokeDasharray="3 2"
      />
    ),
    text: (
      <text x={12} y={17} textAnchor="middle" className="fill-current" style={{ fontSize: 14, fontWeight: 700 }}>
        T
      </text>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" className={c} aria-hidden>
      {map[kind]}
    </svg>
  );
}

let seq = 0;
const newKey = () => `n${Date.now().toString(36)}${(seq++).toString(36)}`;
const meters = (cm: number) => String(cm / 100).replace(".", ",");
const parseMeters = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

/** `otherLabels` : numéros des tables des autres salles de l'établissement (un numéro est unique dans tout l'établissement). */
export function FloorEditor({
  roomId,
  version,
  initial,
  otherLabels = [],
}: {
  roomId: string;
  version: number;
  initial: Doc;
  otherLabels?: { label: string; room: string }[];
}) {
  const router = useRouter();
  const [doc, setDoc] = useState<Doc>(initial);
  const [past, setPast] = useState<Doc[]>([]);
  const [future, setFuture] = useState<Doc[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [px, setPx] = useState(1);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [saving, startSave] = useTransition();
  const [sizeDraft, setSizeDraft] = useState({ w: meters(initial.widthCm), h: meters(initial.heightCm) });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // Après un enregistrement, la page renvoie le plan relu en base (nouvelle version, identifiants des nouveaux éléments).
  const loaded = useRef(version);
  const [ver, setVer] = useState(version);
  useEffect(() => {
    if (loaded.current === version) return;
    loaded.current = version;
    setDoc(initial);
    setVer(version);
    setSizeDraft({ w: meters(initial.widthCm), h: meters(initial.heightCm) });
    setPast([]);
    setFuture([]);
    setDirty(false);
    setSelected(null);
  }, [version, initial]);
  const docRef = useLatest(doc);

  // Pixels par centimètre à l'écran (taille des poignées, constante quel que soit le zoom).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => setPx(Math.max(0.05, el.getBoundingClientRect().width / (doc.widthCm + 40)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc.widthCm, zoom]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Modification avec historique (annuler / rétablir). */
  const change = useCallback(
    (fn: (d: Doc) => Doc, record = true) => {
      if (record) {
        setPast((p) => [...p.slice(-79), docRef.current]);
        setFuture([]);
      }
      setDoc((d) => fn(d));
      setDirty(true);
      setMsg(null);
    },
    [docRef],
  );
  const patchItem = useCallback(
    (key: string, patch: Partial<CanvasItem>, record = true) =>
      change((d) => ({ ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }), record),
    [change],
  );

  const undo = useCallback(
    () =>
      setPast((p) => {
        if (!p.length) return p;
        setFuture((f) => [docRef.current, ...f]);
        setDoc(p[p.length - 1]!);
        setDirty(true);
        return p.slice(0, -1);
      }),
    [docRef],
  );
  const redo = useCallback(
    () =>
      setFuture((f) => {
        if (!f.length) return f;
        setPast((p) => [...p, docRef.current]);
        setDoc(f[0]!);
        setDirty(true);
        return f.slice(1);
      }),
    [docRef],
  );

  const toSvg = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!,
      m = svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };

  /** Centre de la partie visible du plan (sous la barre d'outils, au-dessus de la barre d'onglets du téléphone), pour poser un nouvel élément là où l'on regarde. */
  const visibleCenter = () => {
    const svg = svgRef.current,
      box = svg?.parentElement?.getBoundingClientRect(),
      r = svg?.getBoundingClientRect();
    if (!svg || !box || !r) return { x: doc.widthCm / 2, y: doc.heightCm / 2 };
    const toolbar = toolbarRef.current?.getBoundingClientRect().bottom ?? 0;
    const tabs = document.querySelector<HTMLElement>('nav[aria-label="Raccourcis"]');
    const bottomBar = tabs && tabs.offsetParent !== null ? tabs.getBoundingClientRect().top : window.innerHeight;
    const left = Math.max(r.left, box.left, 0),
      right = Math.min(r.right, box.right, window.innerWidth);
    const top = Math.max(r.top, box.top, toolbar),
      bottom = Math.min(r.bottom, box.bottom, bottomBar);
    const p = toSvg({ clientX: (left + right) / 2, clientY: bottom > top ? (top + bottom) / 2 : r.top + r.height / 2 });
    return { x: Math.min(Math.max(p.x, 50), doc.widthCm - 50), y: Math.min(Math.max(p.y, 50), doc.heightCm - 50) };
  };

  const add = (kind: FloorKind, shape?: TableShape) => {
    const c = visibleCenter();
    const base = defaultItem(kind, shape);
    // Décale légèrement si un élément occupe déjà exactement cette place.
    let x = snap(c.x),
      y = snap(c.y);
    while (doc.items.some((i) => i.x === x && i.y === y)) {
      x += 20;
      y += 20;
    }
    const label =
      kind === "table"
        ? nextTableLabel([
            ...otherLabels.map((o) => o.label),
            ...doc.items.map((i) => (i.kind === "table" ? i.label : null)),
          ])
        : kind === "zone"
          ? "Zone"
          : kind === "text"
            ? "Texte"
            : null;
    const item: CanvasItem = {
      ...base,
      key: newKey(),
      id: null,
      label,
      x: Math.min(x, doc.widthCm),
      y: Math.min(y, doc.heightCm),
    };
    change((d) => ({ ...d, items: [...d.items, item] }));
    setSelected(item.key);
  };

  const remove = (key: string) => {
    change((d) => ({ ...d, items: d.items.filter((i) => i.key !== key) }));
    setSelected(null);
  };
  const duplicate = (key: string) => {
    const src = doc.items.find((i) => i.key === key);
    if (!src) return;
    const copy: CanvasItem = {
      ...src,
      key: newKey(),
      id: null,
      x: Math.min(src.x + 30, doc.widthCm),
      y: Math.min(src.y + 30, doc.heightCm),
      label:
        src.kind === "table"
          ? nextTableLabel([
              ...otherLabels.map((o) => o.label),
              ...doc.items.map((i) => (i.kind === "table" ? i.label : null)),
            ])
          : src.label,
    };
    change((d) => ({ ...d, items: [...d.items, copy] }));
    setSelected(copy.key);
  };

  const onItemPointerDown = (e: ReactPointerEvent, key: string, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSelected(key);
    const it = doc.items.find((i) => i.key === key)!;
    const p = toSvg(e);
    drag.current = { mode, key, dx: p.x - it.x, dy: p.y - it.y, pushed: false };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const it = docRef.current.items.find((i) => i.key === d.key);
    if (!it) return;
    const p = toSvg(e);
    let patch: Partial<CanvasItem>;
    if (d.mode === "move") {
      patch = {
        x: Math.min(Math.max(snap(p.x - d.dx), 0), docRef.current.widthCm),
        y: Math.min(Math.max(snap(p.y - d.dy), 0), docRef.current.heightCm),
      };
    } else if (d.mode === "rotate") {
      const a = (Math.atan2(p.y - it.y, p.x - it.x) * 180) / Math.PI + 90;
      patch = { rotation: normRotation(Math.round(a / 15) * 15) };
    } else {
      const r = (it.rotation * Math.PI) / 180,
        dx = p.x - it.x,
        dy = p.y - it.y;
      const lx = Math.abs(dx * Math.cos(r) + dy * Math.sin(r)),
        ly = Math.abs(-dx * Math.sin(r) + dy * Math.cos(r));
      const min = it.kind === "table" ? 40 : 5;
      const w = Math.min(Math.max(snap(2 * lx), min), ITEM_LIMITS.max),
        h = Math.min(Math.max(snap(2 * ly), min), ITEM_LIMITS.max);
      patch = it.kind === "table" && it.shape !== "rect" ? { w: Math.max(w, h), h: Math.max(w, h) } : { w, h };
    }
    if (Object.entries(patch).every(([k, v]) => it[k as keyof CanvasItem] === v)) return;
    patchItem(d.key, patch, !d.pushed);
    d.pushed = true;
  };
  const endDrag = () => {
    drag.current = null;
  };

  // Clavier : flèches (5 cm, Maj : 50 cm), Suppr, Ctrl+Z / Ctrl+Y, Ctrl+D.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (!selected) return;
      const it = docRef.current.items.find((i) => i.key === selected);
      if (!it) return;
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate(selected);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove(selected);
        return;
      }
      if (e.key === "Escape") {
        setSelected(null);
        return;
      }
      const step = e.shiftKey ? 50 : 5;
      const mv: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const m = mv[e.key];
      if (m) {
        e.preventDefault();
        patchItem(selected, {
          x: Math.min(Math.max(it.x + m[0], 0), docRef.current.widthCm),
          y: Math.min(Math.max(it.y + m[1], 0), docRef.current.heightCm),
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const sel = doc.items.find((i) => i.key === selected) ?? null;
  const overlaps = useMemo(() => overlappingTables(doc.items), [doc.items]);
  const dups = useMemo(() => duplicateLabels(doc.items), [doc.items]);
  const cap = capacity(doc.items);
  const outside = doc.items.filter((i) => {
    const b = boundingBox(i);
    return b.minX < -1 || b.minY < -1 || b.maxX > doc.widthCm + 1 || b.maxY > doc.heightCm + 1;
  }).length;
  const missing = doc.items.filter((i) => i.kind === "table" && !i.label?.trim()).length;

  const applySize = () => {
    const w = parseMeters(sizeDraft.w),
      h = parseMeters(sizeDraft.h);
    if (!(w >= 200 && w <= 10000 && h >= 200 && h <= 10000)) {
      setMsg({ tone: "danger", text: "Dimensions de la salle : entre 2 et 100 mètres." });
      return;
    }
    if (doc.items.some((i) => !insideRoom(i, { widthCm: w, heightCm: h }))) {
      setMsg({ tone: "danger", text: "Des éléments seraient hors de la salle : déplacez-les avant de la réduire." });
      return;
    }
    change((d) => ({ ...d, widthCm: w, heightCm: h }));
  };

  const save = () => {
    if (dups.length) {
      setMsg({ tone: "danger", text: `Numéro de table en double : ${dups.join(", ")}.` });
      return;
    }
    if (missing) {
      setMsg({ tone: "danger", text: "Chaque table doit avoir un numéro." });
      return;
    }
    startSave(async () => {
      const r = await saveLayoutAction(roomId, {
        version: ver,
        name: doc.name,
        widthCm: doc.widthCm,
        heightCm: doc.heightCm,
        items: doc.items.map(({ key: _k, ...i }) => ({ ...i, id: i.id ?? null })),
      });
      if (r.status === "success") {
        setDirty(false);
        if (r.version) setVer(r.version);
        setMsg({ tone: "success", text: r.message ?? "Plan enregistré." });
        router.refresh();
      } else setMsg({ tone: "danger", text: r.message ?? "Erreur." });
    });
  };

  const tool =
    "flex min-h-11 shrink-0 items-center gap-1.5 rounded-btn border border-border bg-surface px-2.5 text-xs font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 touch-manipulation";
  const iconBtn =
    "grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none touch-manipulation lg:h-9 lg:w-9";

  return (
    <div className="space-y-3">
      {/* Barre d'outils : ajouter un élément */}
      <div
        ref={toolbarRef}
        className="sticky top-16 lg:top-[72px] z-10 -mx-4 border-b border-border bg-canvas/95 px-4 py-2 backdrop-blur lg:mx-0 lg:rounded-2xl lg:border lg:px-2 lg:shadow-xs"
      >
        <div className="flex items-center gap-2 overflow-x-auto pb-1" role="toolbar" aria-label="Ajouter au plan">
          {PALETTE.map((p) => (
            <button
              key={`${p.kind}-${p.shape ?? ""}`}
              type="button"
              className={tool}
              onClick={() => add(p.kind, p.shape)}
              aria-label={`Ajouter : ${p.label}`}
            >
              <PaletteIcon kind={p.kind} shape={p.shape} />
              <span className="whitespace-nowrap">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={iconBtn}
            onClick={undo}
            disabled={!past.length}
            aria-label="Annuler"
            title="Annuler (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={iconBtn}
            onClick={redo}
            disabled={!future.length}
            aria-label="Rétablir"
            title="Rétablir (Ctrl+Y)"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={iconBtn}
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
            aria-label="Dézoomer"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="num h-11 rounded-btn px-1.5 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg lg:h-9"
            onClick={() => setZoom(1)}
            title="Ajuster à l'écran"
          >
            {Math.round(zoom * 100)} %
          </button>
          <button
            type="button"
            className={iconBtn}
            onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
            aria-label="Zoomer"
          >
            <Plus className="h-4 w-4" />
          </button>
          <span className="text-xs text-muted">
            {pluriel(cap.tables, "table")} · {pluriel(cap.seats, "couvert")}
          </span>
          <Button type="button" onClick={save} disabled={saving || !dirty} className="ml-auto">
            <Save className="h-4 w-4" aria-hidden />
            {saving ? "Enregistrement…" : dirty ? "Enregistrer le plan" : "Enregistré"}
          </Button>
        </div>
      </div>

      <div aria-live="polite">
        {msg && <Alert tone={msg.tone} title={msg.text} />}
        {!msg && dups.length > 0 && <Alert tone="danger" title={`Numéro de table en double : ${dups.join(", ")}`} />}
        {!msg && overlaps.size > 0 && <Alert tone="warning" title="Des tables se chevauchent (entourées en orange)." />}
        {!msg && outside > 0 && (
          <Alert tone="warning" title={`${pluriel(outside, "élément")} dépassent du bord de la salle.`} />
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <div
          className="min-w-0 overflow-auto rounded-[var(--radius-card)] border border-border bg-surface-2 p-2 shadow-xs"
          style={{ maxHeight: "75dvh" }}
        >
          <FloorCanvas
            svgRef={svgRef}
            width={doc.widthCm}
            height={doc.heightCm}
            items={doc.items}
            selected={selected}
            overlaps={overlaps}
            px={px}
            className="block h-auto select-none"
            title={`Plan : ${doc.name}`}
            style={{ width: `${zoom * 100}%`, minWidth: Math.round(zoom * 320) }}
            onItemPointerDown={onItemPointerDown}
            onBackgroundPointerDown={() => setSelected(null)}
          />
          <PointerBridge svgRef={svgRef} onMove={onPointerMove} onEnd={endDrag} />
        </div>

        <aside className="space-y-4">
          {sel ? (
            <ItemPanel
              key={sel.key}
              item={sel}
              onPatch={(p) => patchItem(sel.key, p)}
              onRemove={() => remove(sel.key)}
              onDuplicate={() => duplicate(sel.key)}
              labelTaken={(l) => {
                const k = l.trim().toLowerCase();
                if (
                  doc.items.some((i) => i.key !== sel.key && i.kind === "table" && i.label?.trim().toLowerCase() === k)
                )
                  return "dans cette salle";
                const o = otherLabels.find((x) => x.label.trim().toLowerCase() === k);
                return o ? `dans « ${o.room} »` : null;
              }}
            />
          ) : (
            <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5 text-sm text-muted shadow-xs">
              <p className="text-body font-semibold text-fg">Comment faire</p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs">
                <li>Ajoutez une table ou un élément avec les boutons du haut.</li>
                <li>Faites-le glisser au doigt ou à la souris pour le placer.</li>
                <li>Touchez-le pour changer le numéro, les couverts, la forme et la taille.</li>
                <li>Carré bleu : agrandir. Rond au-dessus : tourner.</li>
                <li>Pensez à « Enregistrer le plan ».</li>
              </ul>
            </div>
          )}
          <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
            <p className="mb-3 text-body font-semibold text-fg">Salle</p>
            <div className="space-y-3">
              <div>
                <Label htmlFor="r-name" required>
                  Nom
                </Label>
                <Input
                  id="r-name"
                  value={doc.name}
                  maxLength={60}
                  onChange={(e) => change((d) => ({ ...d, name: e.target.value }), false)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="r-w">Largeur (m)</Label>
                  <Input
                    id="r-w"
                    inputMode="decimal"
                    value={sizeDraft.w}
                    onChange={(e) => setSizeDraft((s) => ({ ...s, w: e.target.value }))}
                    onBlur={applySize}
                  />
                </div>
                <div>
                  <Label htmlFor="r-h">Profondeur (m)</Label>
                  <Input
                    id="r-h"
                    inputMode="decimal"
                    value={sizeDraft.h}
                    onChange={(e) => setSizeDraft((s) => ({ ...s, h: e.target.value }))}
                    onBlur={applySize}
                  />
                </div>
              </div>
              <p className="text-xs text-muted">Quadrillage : un carreau = 50 cm, un grand carreau = 1 m.</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Suit le glisser sur tout l'écran (le pointeur est capturé par le plan). */
function PointerBridge({
  svgRef,
  onMove,
  onEnd,
}: {
  svgRef: React.RefObject<SVGSVGElement | null>;
  onMove: (e: ReactPointerEvent) => void;
  onEnd: () => void;
}) {
  const move = useLatest(onMove),
    end = useLatest(onEnd);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const m = (e: PointerEvent) => move.current(e as unknown as ReactPointerEvent);
    const u = () => end.current();
    el.addEventListener("pointermove", m);
    el.addEventListener("pointerup", u);
    el.addEventListener("pointercancel", u);
    el.addEventListener("lostpointercapture", u);
    return () => {
      el.removeEventListener("pointermove", m);
      el.removeEventListener("pointerup", u);
      el.removeEventListener("pointercancel", u);
      el.removeEventListener("lostpointercapture", u);
    };
  }, [svgRef, move, end]);
  return null;
}

function NumberField({
  id,
  label,
  value,
  onCommit,
  min,
  max,
  unit,
  step = 1,
}: {
  id: string;
  label: string;
  value: number;
  onCommit: (n: number) => void;
  min: number;
  max: number;
  unit?: string;
  step?: number;
}) {
  const [v, setV] = useState(String(value));
  if (useChanged(value)) setV(String(value));
  const commit = (s: string) => {
    const n = Math.round(Number(s.replace(",", ".")));
    if (Number.isFinite(n)) onCommit(Math.min(Math.max(n, min), max));
    else setV(String(value));
  };
  const btn =
    "grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 touch-manipulation lg:h-9 lg:w-9";
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className={btn}
          aria-label={`Moins — ${label}`}
          onClick={() => onCommit(Math.max(min, value - step))}
        >
          <Minus className="h-4 w-4" />
        </button>
        <input
          id={id}
          inputMode="numeric"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
          }}
          className="num h-11 w-16 rounded-btn border border-border text-center text-base font-medium text-fg lg:h-9 lg:text-sm"
        />
        <button
          type="button"
          className={btn}
          aria-label={`Plus — ${label}`}
          onClick={() => onCommit(Math.min(max, value + step))}
        >
          <Plus className="h-4 w-4" />
        </button>
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </div>
    </div>
  );
}

function ItemPanel({
  item,
  onPatch,
  onRemove,
  onDuplicate,
  labelTaken,
}: {
  item: CanvasItem;
  onPatch: (p: Partial<CanvasItem>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  labelTaken: (l: string) => string | null;
}) {
  const [label, setLabel] = useState(item.label ?? "");
  const isTable = item.kind === "table";
  const lockRatio = isTable && item.shape !== "rect";
  const taken = isTable && label.trim() !== "" ? labelTaken(label) : null;
  const commitLabel = () => {
    if (label.trim() !== (item.label ?? "")) onPatch({ label: label.trim() || null });
  };
  const setShape = (shape: TableShape) => {
    if (shape === item.shape) return;
    const d = defaultItem("table", shape);
    onPatch(
      shape === "rect"
        ? { shape, w: Math.max(item.w, d.w), h: Math.min(item.h, d.h) }
        : { shape, w: Math.max(item.w, item.h), h: Math.max(item.w, item.h) },
    );
  };
  return (
    <div className="space-y-4 rounded-[var(--radius-card)] border border-accent/50 bg-surface p-5 shadow-xs">
      <p className="text-body font-semibold text-fg">{isTable ? `Table ${item.label ?? ""}` : kindLabel(item.kind)}</p>
      {isTable && (
        <div>
          <Label htmlFor="it-label" required>
            Numéro de table
          </Label>
          <Input
            id="it-label"
            value={label}
            maxLength={ITEM_LIMITS.labelMax}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={commitLabel}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitLabel();
            }}
            aria-invalid={!!taken || !label.trim() || undefined}
            placeholder="Ex. 12, T4, Bar 2"
          />
          {taken && <p className="mt-1 text-xs text-danger">Ce numéro est déjà pris {taken}.</p>}
        </div>
      )}
      {(item.kind === "zone" || item.kind === "text" || item.kind === "bar") && (
        <div>
          <Label htmlFor="it-text">
            {item.kind === "zone" ? "Nom de la zone" : item.kind === "bar" ? "Nom affiché" : "Texte"}
          </Label>
          <Input
            id="it-text"
            value={label}
            maxLength={ITEM_LIMITS.labelMax}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={commitLabel}
            placeholder={
              item.kind === "zone" ? "Ex. Terrasse, Fumeur" : item.kind === "bar" ? "Bar" : "Ex. Entrée, Cuisine"
            }
          />
        </div>
      )}
      {isTable && (
        <>
          <fieldset>
            <legend className="mb-1.5 text-meta font-medium text-muted">Forme</legend>
            <div className="grid grid-cols-3 gap-2">
              {TABLE_SHAPES.map((s) => (
                <button
                  key={s.code}
                  type="button"
                  aria-pressed={item.shape === s.code}
                  onClick={() => setShape(s.code)}
                  className={`flex min-h-11 flex-col items-center justify-center rounded-btn border text-xs font-medium ${item.shape === s.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
                >
                  <PaletteIcon kind="table" shape={s.code} />
                  {s.label}
                </button>
              ))}
            </div>
          </fieldset>
          <NumberField
            id="it-seats"
            label="Couverts"
            value={item.seats ?? 1}
            min={1}
            max={ITEM_LIMITS.maxSeats}
            onCommit={(n) => onPatch({ seats: n })}
          />
        </>
      )}
      {item.kind === "zone" && (
        <fieldset>
          <legend className="mb-1.5 text-meta font-medium text-muted">Couleur</legend>
          <div className="flex gap-2">
            {ZONE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Couleur ${c}`}
                aria-pressed={item.color === c}
                onClick={() => onPatch({ color: c })}
                className={`h-9 w-9 rounded-full border-2 ${item.color === c ? "border-fg" : "border-transparent"}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-3">
        {lockRatio ? (
          <NumberField
            id="it-size"
            label={item.shape === "round" ? "Diamètre" : "Côté"}
            value={item.w}
            min={40}
            max={400}
            step={5}
            unit="cm"
            onCommit={(n) => onPatch({ w: n, h: n })}
          />
        ) : (
          <>
            <NumberField
              id="it-w"
              label="Longueur"
              value={item.w}
              min={isTable ? 40 : 5}
              max={ITEM_LIMITS.max}
              step={item.kind === "wall" || item.kind === "zone" ? 50 : 5}
              unit="cm"
              onCommit={(n) => onPatch({ w: n })}
            />
            <NumberField
              id="it-h"
              label={item.kind === "wall" || item.kind === "door" || item.kind === "window" ? "Épaisseur" : "Largeur"}
              value={item.h}
              min={isTable ? 40 : 5}
              max={ITEM_LIMITS.max}
              step={5}
              unit="cm"
              onCommit={(n) => onPatch({ h: n })}
            />
          </>
        )}
        {!(isTable && item.shape === "round") && item.kind !== "plant" && (
          <div>
            <Label htmlFor="it-rot">Rotation</Label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9 lg:w-9"
                aria-label="Tourner à gauche de 15°"
                onClick={() => onPatch({ rotation: normRotation(item.rotation - 15) })}
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <span id="it-rot" className="w-14 text-center text-sm font-medium num">
                {item.rotation}°
              </span>
              <button
                type="button"
                className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9 lg:w-9"
                aria-label="Tourner à droite de 15°"
                onClick={() => onPatch({ rotation: normRotation(item.rotation + 15) })}
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="h-11 rounded-btn border border-border bg-surface px-2 text-xs font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
                onClick={() => onPatch({ rotation: normRotation(item.rotation + 90) })}
              >
                +90°
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onDuplicate}
          className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-btn border border-border bg-surface text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          <Copy className="h-4 w-4" aria-hidden />
          Dupliquer
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-btn border border-danger/50 bg-surface text-sm font-semibold text-danger shadow-xs hover:bg-danger/8"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Retirer
        </button>
      </div>
    </div>
  );
}
