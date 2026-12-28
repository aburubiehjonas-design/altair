"use client";
/** Les gestes de l'éditeur PDF : poser, corriger, déplacer, dessiner, remplir. Rien n'est envoyé avant l'enregistrement. */
import { useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import type { Edit } from "@/lib/pdf-engine/annotate";
import type { PageField } from "@/lib/pdf-engine/form-fields";
import type { FontVerdict, TextLine } from "@/lib/pdf-engine/text-edit";
import { DRAWS, lineKey, measure, sampleFill } from "./editor-commun";
import {
  answerLabel,
  boxOf,
  nearestLine,
  newImageBox,
  typedInside,
  type EditorImage,
  type ItemBox,
} from "./editor-items";
import type { EtatEditeur } from "./editor-etat";
import { mouvements, prolonge } from "@/lib/web/mouvements";

/** Le point touché, en fractions de la page affichée. */
const pointDans = (el: HTMLElement, e: { clientX: number; clientY: number }): [number, number] => {
  const b = el.getBoundingClientRect();
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return [c((e.clientX - b.left) / b.width), c((e.clientY - b.top) / b.height)];
};
const rectOf = (a: [number, number], b: [number, number]) => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.max(0.002, Math.abs(b[0] - a[0])),
  h: Math.max(0.002, Math.abs(b[1] - a[1])),
});

export type GestesAjouts = ReturnType<typeof useGestesAjouts>;

/** Ajouter, changer ou retirer un ajout ; finir une zone de texte. */
export function useGestesAjouts(s: EtatEditeur) {
  const { r, edits, setEdits, typing, setTyping, setPicked, setMode } = s;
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
    const { i } = typing;
    const e = r ? typedInside(typing.e, r, measure) : typing.e;
    setTyping(null);
    if (!e.v.trim()) {
      if (i !== null) removeAt(i);
    } else if (i === null) setEdits((cur) => [...cur, e]);
    else if (edits[i] !== e) replaceAt(i, e);
  };

  return { add, replaceAt, removeAt, doneTyping };
}

export type GestesLignes = ReturnType<typeof useGestesLignes>;

/** Corriger une ligne du PDF : fond relevé sur la page, police demandée au serveur. */
export function useGestesLignes(
  s: EtatEditeur,
  checkFont: (line: TextLine, text: string) => Promise<FontVerdict | string>,
) {
  const { page, edits, setEdits, setFixing, setRewriting } = s;
  const [verdicts, setVerdicts] = useState<Record<string, FontVerdict | string>>({});
  const [fills, setFills] = useState<Record<string, string>>({});
  const img = useRef<HTMLImageElement>(null);
  const fixStart = (l: TextLine) => {
    const k = lineKey(page, l);
    if (!fills[k] && img.current) setFills((c) => ({ ...c, [k]: sampleFill(img.current!, l) }));
    setRewriting(false);
    setFixing(l);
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

  return { img, verdicts, fills, fixStart, fixLine, fixedOn };
}

export type GestesObjets = ReturnType<typeof useGestesObjets>;

/** Images (ajoutées ou déjà dans le document) et champs d'un formulaire. */
export function useGestesObjets(
  s: EtatEditeur,
  { add }: GestesAjouts,
  addImage: (file: File) => Promise<{ i: number; image: EditorImage } | string>,
) {
  const { page, edits, setEdits, r, setError } = s;
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** Image du document à remplacer par le prochain fichier choisi. */
  const replacing = useRef<{ k: number; box: ItemBox } | null>(null);
  /** Ouvre le choix d'un fichier, pour une nouvelle image ou pour remplacer celle du document. */
  const choisirImage = (cible: { k: number; box: ItemBox } | null) => {
    replacing.current = cible;
    picker.current?.click();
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
      return v === f.value ? rest : [...rest, { t: "champ", p: page, n: f.name, v, q: answerLabel(f, v) }];
    }, `champ:${f.name}`);

  return { sending, picker, choisirImage, onImage, docEdit, changeDoc, fieldValue, fill };
}

export type GestesPage = ReturnType<typeof useGestesPage>;

/** Le doigt ou la souris sur la page : poser au toucher, tracer en glissant. */
export function useGestesPage(s: EtatEditeur, { add }: GestesAjouts, { fixStart }: GestesLignes) {
  const { page, r, box, scale, mode, color, size, typing, setTyping, setPicked, fixing, setDraft, setEdits } = s;
  const [sig, setSig] = useState<[number, number][][]>([]);
  const start = useRef<[number, number] | null>(null);
  /** Le tracé tel qu'il est au dernier mouvement : l'écran suit après, un geste vif en perdait la fin (C11-191). */
  const trace = useRef<Edit | null>(null);
  const tracer = (d: Edit | null) => {
    trace.current = d;
    setDraft(d);
  };
  const at = (e: { clientX: number; clientY: number }) => pointDans(box.current!, e);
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
  const down = (e: RPointerEvent) => {
    // La paume ou un deuxième doigt tirait le trait vers lui.
    if (!e.isPrimary || e.button !== 0) return;
    closing.current = typing !== null || fixing !== null;
    if (!r || !DRAWS.has(mode)) return;
    const p = at(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    start.current = p;
    if (mode === "dessin") tracer({ t: "dessin", p: page, c: color, e: 1.5, pts: [[p]] });
  };
  const move = (e: RPointerEvent) => {
    if (!start.current || !e.isPrimary) return;
    const p = at(e);
    const draft = trace.current;
    if (mode === "dessin" && draft?.t === "dessin") {
      tracer({ ...draft, pts: [prolonge(draft.pts[0]!, mouvements(e.nativeEvent).map(at), 0.003)] });
      return;
    }
    const b = rectOf(start.current, p);
    tracer(
      mode === "masquer"
        ? { t: "masquer", p: page, ...b }
        : mode === "forme"
          ? { t: "forme", p: page, c: color, e: 2, ...b }
          : { t: "surligner", p: page, c: color === "noir" ? "jaune" : color, ...b },
    );
  };
  const up = (e: RPointerEvent) => {
    if (!e.isPrimary) return;
    start.current = null;
    const fini = trace.current;
    if (fini) setEdits((cur) => [...cur, fini]);
    tracer(null);
  };

  return { sig, setSig, place, down, move, up };
}
