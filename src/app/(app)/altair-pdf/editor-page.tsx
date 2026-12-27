"use client";
/** La page du PDF en grand et tout ce qui se pose dessus. */
import { ImagePlus, LoaderCircle, PenLine, Trash2 } from "lucide-react";
import type { PageRender } from "@/lib/pdf-engine/preview";
import { DRAWS, editLabel, lineKey, measure } from "./editor-commun";
import type { EtatEditeur } from "./editor-etat";
import { ItemAction, LineBox, Shape, TextBox } from "./editor-formes";
import type { GestesAjouts, GestesLignes, GestesObjets, GestesPage } from "./editor-gestes";
import { boxOf, checkboxSize, fitEdit, isMovable, keepsRatio, type EditorImage } from "./editor-items";
import { FieldInput, Grab, NoteBox } from "./editor-overlays";

type Calque = { s: EtatEditeur; r: PageRender };

/** Les ajouts dessinés sur la page (l'aperçu exact du serveur les remplace dès qu'il arrive). */
function Ajouts({ s, r, fills, images }: Calque & { fills: GestesLignes["fills"]; images: EditorImage[] }) {
  const { edits, draft, page, typing, exactImage, mode, fixing } = s;
  const shown = [...edits.map((e, i) => ({ e, i })), ...(draft ? [{ e: draft, i: -1 }] : [])].filter(
    ({ e }) => e.p === page,
  );

  return (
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
          fields={e.t === "champ" ? r.fields.filter((f) => f.name === e.n) : undefined}
          pageUrl={r.image}
        />
      ))}
    </svg>
  );
}

/** Les lignes du PDF, à toucher pour corriger. */
function Lignes({ s, r, l: { fixStart, fixedOn } }: Calque & { l: GestesLignes }) {
  const { page, exactImage } = s;
  return (
    <>
      {r.lines.map((l) => {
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
    </>
  );
}

function Champs({ s, r, o: { fieldValue, fill } }: Calque & { o: GestesObjets }) {
  const { scale } = s;
  return (
    <>
      {r.fields.map((f) => (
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
    </>
  );
}

/** Les images déjà dans le document : déplacer, remplacer, retirer. */
function ImagesDuDocument({ s, r, o: { docEdit, changeDoc, choisirImage } }: Calque & { o: GestesObjets }) {
  const { page, picked, setPicked } = s;
  // Les plus grandes dessous : une petite image posée sur un fond reste saisissable.
  return (
    <>
      {[...r.images]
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
                  choisirImage({ k: m.k, box });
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
    </>
  );
}

/** Les ajouts à déplacer, agrandir, rouvrir ou retirer. */
function AjoutsADeplacer({ s, r, a: { replaceAt, removeAt } }: Calque & { a: GestesAjouts }) {
  const { edits, page, typing, setTyping, picked, setPicked } = s;
  return (
    <>
      {edits.map((e, i) => {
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
    </>
  );
}

/** Texte ou note en cours de frappe. */
function EnFrappe({ s, doneTyping }: { s: EtatEditeur; doneTyping: () => void }) {
  const { typing, setTyping, scale } = s;
  return (
    <>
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
    </>
  );
}

export function PageEditee({
  s,
  r,
  a,
  l,
  o,
  g,
  images,
}: Calque & { a: GestesAjouts; l: GestesLignes; o: GestesObjets; g: GestesPage; images: EditorImage[] }) {
  const { page, box, scale, mode, zoom, fixing, setFixing, setRewriting, fixKey, shot, exactImage } = s;
  const { img, fills, fixLine, fixedOn } = l;
  const { down, move, up, place } = g;
  return (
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
          onPointerCancel={up}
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
          <Ajouts s={s} r={r} fills={fills} images={images} />
          {mode === "corriger" && <Lignes s={s} r={r} l={l} />}
          {fixing && (
            <LineBox
              line={fixing}
              value={fixedOn(fixing)?.v ?? fixing.text}
              scale={scale}
              pageW={r.widthPt}
              pageH={r.heightPt}
              fill={fills[lineKey(page, fixing)] ?? "#ffffff"}
              onRewrite={setRewriting}
              onDone={(v) => {
                fixLine(fixing, v);
                setFixing(null);
              }}
            />
          )}
          {mode === "champ" && <Champs s={s} r={r} o={o} />}
          {mode === "choisir" && <ImagesDuDocument s={s} r={r} o={o} />}
          {mode === "choisir" && <AjoutsADeplacer s={s} r={r} a={a} />}
          <EnFrappe s={s} doneTyping={a.doneTyping} />
        </div>
      </div>
    </div>
  );
}
