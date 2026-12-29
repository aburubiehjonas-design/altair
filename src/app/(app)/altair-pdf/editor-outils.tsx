"use client";
/** La barre d'outils de l'éditeur PDF : outil, annuler et rétablir, couleur, taille, zoom. */
import { useState, type ReactNode } from "react";
import { ChevronDown, Redo2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import { COLORED, CSS, MODES, ZOOMS, iconButton } from "./editor-commun";
import type { EtatEditeur } from "./editor-etat";
import type { GestesAjouts, GestesObjets } from "./editor-gestes";

function ListeOutils({
  s,
  toolsOpen,
  setToolsOpen,
  choisirImage,
}: {
  s: EtatEditeur;
  toolsOpen: boolean;
  setToolsOpen: (open: boolean) => void;
  choisirImage: GestesObjets["choisirImage"];
}) {
  const { mode, setMode, setPicked, hasFields } = s;
  return (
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
            if (m === "image") choisirImage(null);
          }}
          aria-pressed={mode === m}
          data-pdf-mode={m}
          className={`inline-flex items-center gap-1.5 rounded-btn text-sm max-md:min-h-14 max-md:flex-col max-md:justify-center max-md:p-1 max-md:text-center max-md:text-xs md:h-11 md:whitespace-nowrap md:px-2.5 lg:h-10 ${mode === m ? "bg-accent-soft font-semibold text-accent" : "hover:bg-surface-2"}`}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
        </button>
      ))}
    </div>
  );
}

function Annulation({ s }: { s: EtatEditeur }) {
  const { undoOnce, redoOnce, history } = s;
  return (
    <>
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
    </>
  );
}

function CouleurEtTaille({ s, replaceAt }: { s: EtatEditeur; replaceAt: GestesAjouts["replaceAt"] }) {
  const { edits, mode, color, setColor, size, setSize, picked } = s;
  const pickedEdit = typeof picked === "number" ? edits[picked] : undefined;
  const tint = pickedEdit && "c" in pickedEdit ? pickedEdit.c : null;
  if (!COLORED.has(mode) && !tint) return null;
  return (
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
  );
}

function Zoom({ s }: { s: EtatEditeur }) {
  const { zoom, setZoom } = s;
  return (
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
  );
}

export function BarreOutils({
  s,
  a,
  o,
  imageAccept,
  saveButton,
}: {
  s: EtatEditeur;
  a: GestesAjouts;
  o: GestesObjets;
  imageAccept: string;
  saveButton: ReactNode;
}) {
  const { picker, choisirImage, onImage } = o;
  /** Téléphone : la liste des outils est repliée, seul celui qui sert est affiché. */
  const [toolsOpen, setToolsOpen] = useState(false);
  const current = MODES.find((m) => m.mode === s.mode)!;
  return (
    <div className="rounded-card border border-border bg-surface p-1.5 max-xl:sticky max-xl:top-[calc(4.25rem+var(--encoche-haut,env(safe-area-inset-top)))] couche:max-lg:top-2 max-xl:z-10 max-xl:shadow-sm">
      <ListeOutils s={s} toolsOpen={toolsOpen} setToolsOpen={setToolsOpen} choisirImage={choisirImage} />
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
          <ChevronDown className={`ml-auto h-4 w-4 shrink-0 transition ${toolsOpen ? "rotate-180" : ""}`} aria-hidden />
        </button>
        <span className="md:order-last md:ml-auto xl:hidden">{saveButton}</span>
        <span className="basis-full md:hidden" aria-hidden />
        <Annulation s={s} />
        <CouleurEtTaille s={s} replaceAt={a.replaceAt} />
        <Zoom s={s} />
      </div>
    </div>
  );
}
