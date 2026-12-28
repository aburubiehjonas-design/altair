"use client";
/** Éditeur AltairPDF : saisir, déplacer et agrandir un ajout ou une image ; remplir un champ ; écrire une note. */
import { useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from "react";
import type { PageField } from "@/lib/pdf-engine/form-fields";
import { moveBox, sizeBox, type ItemBox } from "./editor-items";

const pct = (b: ItemBox) => ({
  left: `${b.x * 100}%`,
  top: `${b.y * 100}%`,
  width: `${b.w * 100}%`,
  height: `${b.h * 100}%`,
});

/** Cadre saisissable à la souris, au doigt ou au clavier (flèches, Maj pour aller plus loin, Suppr). */
export function Grab({
  box,
  label,
  selected,
  pinned = false,
  resizable,
  ratio,
  onSelect,
  onChange,
  onRemove,
  onOpen,
  children,
}: {
  box: ItemBox;
  label: string;
  selected: boolean;
  /** Le premier toucher choisit seulement, il ne déplace pas (fond de page). */
  pinned?: boolean;
  resizable: boolean;
  ratio: boolean;
  onSelect: () => void;
  /** `nudge` : pas à pas au clavier. */
  onChange: (to: ItemBox, nudge?: boolean) => void;
  onRemove: () => void;
  /** Double-clic : modifier le contenu. */
  onOpen?: () => void;
  /** Barre d'actions, montrée quand l'ajout est choisi. */
  children?: ReactNode;
}) {
  const [live, setLive] = useState<ItemBox | null>(null);
  const start = useRef<{ x: number; y: number; w: number; h: number; size: boolean; to?: ItemBox } | null>(null);
  const b = live ?? box;
  const down = (e: RPointerEvent, size: boolean) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    onSelect();
    if (pinned && !selected) return;
    const page = (e.currentTarget as HTMLElement).closest("[data-pdf-page]")!.getBoundingClientRect();
    start.current = { x: e.clientX, y: e.clientY, w: page.width, h: page.height, size };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent) => {
    const s = start.current;
    if (!s) return;
    e.stopPropagation();
    // Bouton lâché sans que la page le sache (clic droit, hors de la fenêtre) : le geste est fini (C11-190).
    if (!e.buttons) return up(e);
    const [dx, dy] = [(e.clientX - s.x) / s.w, (e.clientY - s.y) / s.h];
    // Un doigt qui tremble n'est pas un déplacement.
    if (!s.to && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4) return;
    s.to = s.size ? sizeBox(box, dx, dy, ratio) : moveBox(box, dx, dy);
    setLive(s.to);
  };
  const up = (e: RPointerEvent) => {
    const s = start.current;
    if (!s) return;
    e.stopPropagation();
    start.current = null;
    // Pas `live` : un geste vif finit avant que l'écran ait suivi (C11-191).
    if (s.to) onChange(s.to);
    setLive(null);
  };
  const drag = { onPointerMove: move, onPointerUp: up, onPointerCancel: up };
  return (
    <div className="absolute" style={pct(b)} onClick={(e) => e.stopPropagation()} data-pdf-item>
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        className={`absolute min-h-0 min-w-0 cursor-grab rounded-sm ${pinned && !selected ? "" : "touch-none"} outline-1 ${selected ? "outline outline-2 outline-accent" : "outline-dashed outline-accent/60 hover:outline-accent"}`}
        style={{ inset: -4 }}
        onPointerDown={(e) => down(e, false)}
        {...drag}
        onFocus={onSelect}
        onDoubleClick={onOpen}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.02 : 0.002;
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
          if (d) {
            e.preventDefault();
            onChange(moveBox(box, d[0]!, d[1]!), true);
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            onRemove();
          } else if (e.key === "Enter" && onOpen) {
            e.preventDefault();
            onOpen();
          }
        }}
      />
      {selected && resizable && (
        <span
          className="absolute grid h-8 w-8 touch-none place-items-center"
          style={{ right: -16, bottom: -16, cursor: "nwse-resize" }}
          onPointerDown={(e) => down(e, true)}
          {...drag}
          data-pdf-resize
        >
          <span className="h-3.5 w-3.5 rounded-full border-2 border-surface bg-accent shadow" />
        </span>
      )}
      {selected && !live && children && (
        <div
          className={`absolute left-0 z-20 flex overflow-hidden rounded-btn border border-border bg-surface shadow-md ${b.y > 0.12 ? "mb-3" : "top-full mt-5"}`}
          style={b.y > 0.12 ? { bottom: "100%" } : undefined}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Champ de formulaire du PDF, à remplir à sa place. */
export function FieldInput({
  field,
  value,
  scale,
  pageH,
  touch,
  onChange,
}: {
  field: PageField;
  value: string;
  /** Pixels par point. */
  scale: number;
  pageH: number;
  /** Place libre autour d'une case, en pixels : elle s'agrandit jusqu'à 24 px pour le doigt sans gêner ses voisines. */
  touch: number;
  onChange: (v: string) => void;
}) {
  const h = field.h * pageH * scale;
  const common = {
    "aria-label": field.label,
    title: field.max ? `${field.max} caractère${field.max > 1 ? "s" : ""} au plus` : undefined,
    "data-pdf-field": field.name,
    // Taille exacte du champ : agrandi à 44 px comme un champ ordinaire, il recouvrait ses voisins sur téléphone.
    "data-touch-halo": true,
    onPointerDown: (e: RPointerEvent) => e.stopPropagation(),
    onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
    className:
      "absolute min-h-0 min-w-0 rounded-sm border border-accent bg-accent-soft px-1 text-black outline-none focus-visible:ring-2 focus-visible:ring-accent",
    style: { ...pct(field), fontSize: `${Math.max(9, Math.min(18, h * 0.62))}px` },
  };
  if (field.kind === "case")
    // Case à sa taille exacte, pour lire la réponse écrite à côté ; seule la zone à toucher, invisible, s'agrandit.
    return (
      <>
        <input
          {...common}
          type="checkbox"
          checked={value === field.on}
          onChange={(e) => onChange(e.target.checked ? field.on! : "")}
          className="peer absolute min-h-0 min-w-0 -translate-x-1/2 -translate-y-1/2 cursor-pointer opacity-0"
          style={{
            left: `${(field.x + field.w / 2) * 100}%`,
            top: `${(field.y + field.h / 2) * 100}%`,
            width: Math.max(h, Math.min(24, touch)),
            height: Math.max(h, Math.min(24, touch)),
          }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute grid place-items-center rounded-sm border border-accent bg-accent-soft font-bold leading-none text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent"
          style={{ ...pct(field), fontSize: `${h * 0.85}px` }}
        >
          {value === field.on ? "✓" : ""}
        </span>
      </>
    );
  if (field.kind === "liste")
    return (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {field.choices?.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    );
  const max = Math.min(2000, field.max ?? 2000);
  if (field.multiline)
    return <textarea {...common} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />;
  return <input {...common} type="text" value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />;
}

/** Texte d'une note, écrit à côté de son pictogramme. */
export function NoteBox({
  x,
  y,
  value,
  onChange,
  onDone,
}: {
  x: number;
  y: number;
  value: string;
  onChange: (v: string) => void;
  onDone: () => void;
}) {
  return (
    <textarea
      autoFocus
      value={value}
      maxLength={500}
      rows={3}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
      placeholder="Votre note"
      aria-label="Texte de la note"
      data-pdf-notebox
      className="absolute z-20 w-52 rounded-btn border border-accent bg-white p-2 text-sm text-black shadow-md outline-none"
      style={{
        top: `calc(${y * 100}% + 1.75rem)`,
        // Toujours entière sur la page (13 rem de large), même posée au milieu d'un petit écran.
        left: `clamp(0px, ${x * 100}%, calc(100% - 13rem))`,
      }}
    />
  );
}
