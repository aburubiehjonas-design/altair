"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Download, FileDown, ImagePlus, LayoutGrid, Palette, Save, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { followsBrand, withBrand, type BrandKit } from "@/lib/charte/rules";
import { retouchePhoto } from "@/lib/web/retouche-photo";
import Link from "next/link";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  ALIGNS, ALIGN_LABELS, BLEEDS, blockBoxes, FIELD_LABELS, FIELD_MAX, MIN_PRINT_DPI, FONT_FACE_CSS, POSTER_FIELDS, POSTER_FONTS, POSTER_FONT_GROUPS, POSTER_FORMATS, isPosterFont, cssWeight, fontFile, PX_DPI, SIZE_UNITS, SOCIAL_FORMATS, socialByCode, socialFormat, customSizeSchema, layoutPoster,
  parseFields, photoDpi, placeholdersLeft, posterFileName, posterQrText, printable, sheetLayout, textWidth, toMm, trimSize, QR_LABELS, QR_TARGETS, wifiFromFields,
  type PosterLinks, type QrTarget,
  type Bleed, type CustomSize, type Orientation, type PhotoMode, type PosterColors, type PosterField, type PosterFields, type PosterFont, type PosterFormat, type PosterOp, type PosterStyle, type SizeUnit, type Movable,
} from "@/lib/affichage/rules";
import { applyPrompt, readPrompt, type PosterDoc } from "@/lib/affichage/prompt";
import type { BackgroundChoice } from "@/lib/services/poster-backgrounds";
import { savePosterAction, uploadPosterPhotoAction } from "./actions";

type Photo = { id: string; title: string; url: string };
export type PosterEditorProps = {
  id: string; establishmentId: string; template: string; fields: PosterFields; style: PosterStyle; photoMediaId: string | null; format: PosterFormat; orientation: Orientation;
  customSize: CustomSize | null; prompt: string; eventDate: string | null; today: string;
  photos: Photo[]; canManage: boolean;
  /** v0.383 : charte du restaurant (null : pas encore réglée). */
  brand: BrandKit | null;
  /** Fonds d'affiche proposés par ALTAIR à cet établissement (tous événements), et celui posé sur l'affiche. */
  backgrounds: BackgroundChoice[]; backgroundId: string | null;
  /** v0.378 : adresses connues pour le QR code, et logo du restaurant (null : aucun logo enregistré). */
  links: PosterLinks; logoUrl: string | null;
};

const num = (n: number) => String(n).replace(".", ",");
/** Valeur affichée dans une unité (px entiers, cm au millimètre, mm au dixième). */
const fromMm = (mm: number, unit: SizeUnit) => (unit === "px" ? Math.round((mm / 25.4) * PX_DPI) : unit === "cm" ? Math.round(mm) / 10 : Math.round(mm * 10) / 10);

const area = "min-h-24 w-full rounded-[10px] border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const pill = (on: boolean) => `inline-flex h-10 items-center rounded-full border px-3 text-sm lg:h-8 ${on ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:border-border-strong"}`;
const PHOTO_LABEL: Record<PhotoMode, string> = { cadre: "Dans un cadre", fond: "En fond", aucune: "Sans photo" };

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/** Peint la mise en page (mm) sur un canvas, `k` pixels par millimètre, avec `pad` mm de fond perdu visibles autour. */
export function paintPoster(ctx: CanvasRenderingContext2D, ops: PosterOp[], k: number, pad: number, photoImg: HTMLImageElement | null, bgImg: HTMLImageElement | null = null, logoImg: HTMLImageElement | null = null) {
  const X = (v: number) => (v + pad) * k;
  for (const op of ops) {
    ctx.save();
    switch (op.k) {
      case "rect":
        ctx.globalAlpha = op.opacity ?? 1;
        ctx.fillStyle = op.fill;
        ctx.beginPath();
        if (op.r) ctx.roundRect(X(op.x), X(op.y), op.w * k, op.h * k, op.r * k); else ctx.rect(X(op.x), X(op.y), op.w * k, op.h * k);
        ctx.fill();
        break;
      case "background":
      case "photo": {
        const photo = op.k === "background" ? bgImg : photoImg;
        if (!photo) break;
        const bw = op.w * k, bh = op.h * k, s = Math.max(bw / photo.naturalWidth, bh / photo.naturalHeight);
        const iw = photo.naturalWidth * s, ih = photo.naturalHeight * s;
        ctx.beginPath(); ctx.rect(X(op.x), X(op.y), bw, bh); ctx.clip();
        ctx.drawImage(photo, X(op.x) - (iw - bw) / 2, X(op.y) - (ih - bh) / 2, iw, ih);
        break;
      }
      case "qr":
        ctx.translate(X(op.x), X(op.y));
        ctx.scale((op.size / op.n) * k, (op.size / op.n) * k);
        ctx.fillStyle = op.color;
        ctx.fill(new Path2D(op.d));
        break;
      case "logo": {
        if (!logoImg) break;
        const s = Math.min((op.w * k) / logoImg.naturalWidth, (op.h * k) / logoImg.naturalHeight);
        const lw = logoImg.naturalWidth * s, lh = logoImg.naturalHeight * s;
        ctx.drawImage(logoImg, X(op.x), X(op.y) + (op.h * k - lh) / 2, lw, lh);
        break;
      }
      case "line":
        ctx.strokeStyle = op.color; ctx.lineWidth = Math.max(0.5, op.width * k);
        if (op.dash) ctx.setLineDash([op.width * k * 1.5, op.width * k * 2.5]);
        ctx.beginPath(); ctx.moveTo(X(op.x1), X(op.y1)); ctx.lineTo(X(op.x2), X(op.y2)); ctx.stroke();
        break;
      case "text": {
        const w = textWidth(op.text, op.size, op.face);
        const x0 = op.align === "center" ? op.x - w / 2 : op.align === "right" ? op.x - w : op.x;
        ctx.fillStyle = op.color;
        ctx.font = `${cssWeight(op.face)} ${op.size * k}px ${POSTER_FONTS[op.face.family].css}`;
        ctx.textBaseline = "alphabetic";
        ctx.fillText(op.text, X(x0), X(op.y), w * k * 1.02);
        break;
      }
    }
    ctx.restore();
  }
}

async function reduce(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return (await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.88))) ?? file;
}

export function PosterEditor(p: PosterEditorProps) {
  const router = useRouter();
  const initial: PosterDoc = { template: p.template, fields: p.fields, style: p.style, format: p.format, orientation: p.orientation, custom: p.customSize, eventDate: p.eventDate };
  const [doc, setDoc] = useState<PosterDoc>(initial);
  /** Affiche « de départ » de la phrase : l'état avant la phrase, avec les retouches faites à la main. */
  const base = useRef<PosterDoc>(initial);
  const [prompt, setPrompt] = useState(p.prompt);
  const reading = useMemo(() => readPrompt(prompt, p.today), [prompt, p.today]);
  const { fields, style, format, orientation } = doc;
  const eventDate = doc.eventDate ?? "";
  const [sizeDraft, setSizeDraft] = useState<{ w: string; h: string; unit: SizeUnit }>(() => p.customSize ? { w: num(p.customSize.w), h: num(p.customSize.h), unit: p.customSize.unit } : { w: "", h: "", unit: "cm" });
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(p.photoMediaId);
  const [bleed, setBleed] = useState<Bleed>(3);
  const [marks, setMarks] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [guides, setGuides] = useState(true);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  /** Polices gratuites chargées : l'aperçu est redessiné une fois la police arrivée (changement de police en direct). */
  const [fontTick, setFontTick] = useState(0);
  const [photos, setPhotos] = useState<Photo[]>(p.photos);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(460);

  const size = trimSize(format, orientation, doc.custom);
  const photoUrl = photos.find((x) => x.id === photoId)?.url ?? null;
  const [backgroundId, setBackgroundId] = useState<string | null>(p.backgroundId);
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null);
  const [dragTick, setDragTick] = useState(0);
  const bgUrl = p.backgrounds.find((x) => x.id === backgroundId)?.url ?? (backgroundId ? `/affichage/fond/${backgroundId}?e=${p.establishmentId}` : null);
  const themeBackgrounds = p.backgrounds.filter((b) => b.theme === doc.template || b.theme === "tous");
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const ops = useMemo(() => layoutPoster(fields, style, size, { bleed, hasPhoto: !!photo, hasBackground: !!bgImg, hasLogo: !!logoImg }), [fields, style, size.w, size.h, bleed, photo, bgImg, logoImg]);
  const [tab, setTab] = useState<"textes" | "style" | "qr" | "imprimer">("textes");
  const left = placeholdersLeft(fields);
  const canSheet = !!sheetLayout(format, orientation, doc.custom);
  const photoBox = ops.find((o): o is Extract<PosterOp, { k: "photo" }> => o.k === "photo");
  const dpi = photo && photoBox ? photoDpi({ w: photo.naturalWidth, h: photo.naturalHeight }, { w: photoBox.w, h: photoBox.h }) : null;

  useEffect(() => {
    let live = true;
    if (!photoUrl) { setPhoto(null); return; }
    loadImage(photoUrl).then((img) => { if (live) setPhoto(img); }).catch(() => { if (live) { setPhoto(null); setMessage({ tone: "danger", text: "La photo n'a pas pu être chargée." }); } });
    return () => { live = false; };
  }, [photoUrl]);

  useEffect(() => {
    let live = true;
    if (!bgUrl) { setBgImg(null); return; }
    loadImage(bgUrl).then((img) => { if (live) setBgImg(img); }).catch(() => { if (live) { setBgImg(null); setMessage({ tone: "danger", text: "Le fond d'affiche n'a pas pu être chargé." }); } });
    return () => { live = false; };
  }, [bgUrl]);

  useEffect(() => {
    let live = true;
    if (!p.logoUrl || !style.logo) { setLogoImg(null); return; }
    loadImage(p.logoUrl).then((img) => { if (live) setLogoImg(img); }).catch(() => { if (live) setLogoImg(null); });
    return () => { live = false; };
  }, [p.logoUrl, style.logo]);

  useEffect(() => {
    let live = true;
    const families = [...new Set([style.font, style.fontTitre].filter(Boolean))] as PosterFont[];
    const wanted = families.flatMap((family) => [false, true].map((bold) => ({ family, bold }))).filter((f) => fontFile(f));
    if (!wanted.length || typeof document === "undefined" || !document.fonts) return;
    Promise.all(wanted.map((f) => document.fonts.load(`${cssWeight(f)} 40px ${POSTER_FONTS[f.family].css}`)))
      .then(() => { if (live) setFontTick((t) => t + 1); })
      .catch(() => { if (live) setMessage({ tone: "danger", text: "La police n'a pas pu être chargée : l'aperçu utilise une police proche, le PDF reste juste." }); });
    return () => { live = false; };
  }, [style.font, style.fontTitre]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(Math.max(200, Math.min(720, el.clientWidth - 32))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Aperçu : la zone finie et le fond perdu (pointillés rouges = ligne de coupe, pointillés bleus = marge de sécurité).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const pad = bleed;
    const totalW = size.w + 2 * pad, totalH = size.h + 2 * pad;
    // v0.378 : aperçu plus grand, limité à la hauteur de l'écran pour voir l'affiche entière.
    const maxH = Math.max(360, (typeof window !== "undefined" ? window.innerHeight : 900) * 0.8);
    const cssW = Math.min(boxW, (maxH * totalW) / totalH), k = cssW / totalW, cssH = totalH * k;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr);
    c.style.width = `${cssW}px`; c.style.height = `${cssH}px`;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    paintPoster(ctx, ops, k, pad, photo, bgImg, logoImg);
    if (dragging.current) {
      const r = blockBoxes(ops).get(dragging.current.block);
      if (r) { ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = "#0c3974"; ctx.lineWidth = 1.5; ctx.strokeRect((r.x + pad) * k - 3, (r.y + pad) * k - 3, r.w * k + 6, r.h * k + 6); ctx.restore(); }
    }
    if (guides) {
      ctx.save();
      ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      if (pad) { ctx.strokeStyle = "#e0393e"; ctx.strokeRect(pad * k, pad * k, size.w * k, size.h * k); }
      const safe = Math.max(3, Math.min(size.w, size.h) * 0.03);
      ctx.strokeStyle = "#3a8ee6"; ctx.strokeRect((pad + safe) * k, (pad + safe) * k, (size.w - 2 * safe) * k, (size.h - 2 * safe) * k);
      ctx.restore();
    }
  }, [ops, photo, bgImg, logoImg, boxW, bleed, guides, size.w, size.h, dragTick, fontTick]);

  /** Déplacer un texte (ou la photo) en le faisant glisser sur l'aperçu ; il reste toujours dans l'affiche. */
  const dragging = useRef<{ block: Movable; startX: number; startY: number; from: { x: number; y: number } } | null>(null);
  const [hover, setHover] = useState(false);
  const pointMm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const k = rect.width / (size.w + 2 * bleed);
    return { x: (e.clientX - rect.left) / k - bleed, y: (e.clientY - rect.top) / k - bleed };
  };
  const hit = (pt: { x: number; y: number }): Movable | null => {
    let best: { b: Movable; area: number } | null = null;
    for (const [b, r] of blockBoxes(ops)) {
      if (pt.x >= r.x - 2 && pt.x <= r.x + r.w + 2 && pt.y >= r.y - 2 && pt.y <= r.y + r.h + 2 && (!best || r.w * r.h < best.area)) best = { b, area: r.w * r.h };
    }
    return best?.b ?? null;
  };
  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (ro) return;
    const pt = pointMm(e);
    const b = hit(pt);
    if (!b) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = { block: b, startX: pt.x, startY: pt.y, from: style.positions?.[b] ?? { x: 0, y: 0 } };
  }
  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const pt = pointMm(e);
    const d = dragging.current;
    if (!d) { setHover(!ro && !!hit(pt)); return; }
    const clamp = (v: number) => Math.max(-1, Math.min(1, Math.round(v * 1000) / 1000));
    const pos = { x: clamp(d.from.x + (pt.x - d.startX) / size.w), y: clamp(d.from.y + (pt.y - d.startY) / size.h) };
    edit((x) => ({ ...x, style: { ...x.style, positions: { ...x.style.positions, [d.block]: pos } } }));
  }
  function onPointerUp() { if (!dragging.current) return; dragging.current = null; setDragTick((t) => t + 1); }

  /** Retouche à la main : elle devient aussi le départ de la phrase (une phrase modifiée ensuite ne l'efface pas). */
  const edit = (fn: (d: PosterDoc) => PosterDoc) => { const next = fn(doc); base.current = fn(base.current); setDoc(next); setDirty(true); };
  /**
   * Retouches verrouillées : un texte ou une couleur changé à la main garde sa valeur tant que la partie de la phrase
   * qui le règle ne change pas (changer seulement la couleur dans la phrase ne réécrit pas le sous-titre retouché).
   */
  const locks = useRef(new Map<string, { from: string | undefined; value: string }>());
  const lock = (key: string, from: string | undefined, value: string) => locks.current.set(key, { from, value });
  const setField = (f: PosterField, v: string) => {
    const value = printable(v).slice(0, FIELD_MAX[f]);
    lock(`f:${f}`, reading.fields[f], value);
    edit((d) => ({ ...d, fields: { ...d.fields, [f]: value } }));
  };
  const setSize = (f: PosterField, v: number) => edit((d) => ({ ...d, style: { ...d.style, sizes: { ...d.style.sizes, [f]: v } } }));
  const patchStyle = (patch: Partial<PosterStyle>) => {
    if (patch.colors) for (const k of ["fond", "texte", "accent"] as const) if (patch.colors[k] !== style.colors[k]) lock(`c:${k}`, reading.colors[k], patch.colors[k]);
    if (patch.align) lock("align", reading.align, patch.align);
    if (patch.font) lock("font", reading.font, patch.font);
    edit((d) => ({ ...d, style: { ...d.style, ...patch } }));
  };
  const setFormat = (f: PosterFormat) => edit((d) => ({ ...d, format: f }));
  const setOrientation = (o: Orientation) => edit((d) => ({ ...d, orientation: o }));
  const setEventDate = (v: string) => edit((d) => ({ ...d, eventDate: v || null }));

  /** La phrase est relue à chaque frappe et appliquée sur l'affiche de départ. */
  function onPrompt(v: string) {
    setPrompt(v);
    const r = readPrompt(v, p.today);
    const next = applyPrompt(base.current, r);
    const fromReading = (key: string): string | undefined => {
      const [kind, name] = key.split(":");
      return kind === "f" ? r.fields[name as PosterField] : kind === "c" ? r.colors[name as keyof PosterColors] : key === "align" ? r.align : r.font;
    };
    for (const [key, l] of [...locks.current]) {
      if (fromReading(key) !== l.from) { locks.current.delete(key); continue; } // cette partie de la phrase a changé : la phrase reprend la main
      const [kind, name] = key.split(":");
      if (kind === "f") next.fields = { ...next.fields, [name!]: l.value };
      else if (kind === "c") next.style = { ...next.style, colors: { ...next.style.colors, [name!]: l.value } };
      else if (key === "align") next.style = { ...next.style, align: l.value as PosterStyle["align"] };
      else next.style = { ...next.style, font: l.value as PosterFont };
    }
    setDoc(next);
    if (next.custom) setSizeDraft({ w: num(next.custom.w), h: num(next.custom.h), unit: next.custom.unit });
    setSizeError(null);
    setDirty(true);
  }

  /** Taille libre : appliquée dès que largeur et hauteur sont valides. */
  function onSizeDraft(d: { w: string; h: string; unit: SizeUnit }) {
    setSizeDraft(d);
    const r = customSizeSchema.safeParse({ w: d.w.replace(",", "."), h: d.h.replace(",", "."), unit: d.unit });
    if (!r.success) { setSizeError(d.w && d.h ? r.error.issues[0]?.message ?? "Taille invalide" : null); return; }
    setSizeError(null);
    edit((x) => ({ ...x, format: "libre", custom: { w: r.data.w, h: r.data.h, unit: r.data.unit } }));
  }
  function chooseFormat(v: string) {
    const social = v.startsWith("social:") ? socialByCode(v.slice(7)) : undefined;
    if (social) { onSizeDraft({ w: String(social.w), h: String(social.h), unit: "px" }); return; }
    if (v !== "libre") { setFormat(v as PosterFormat); return; }
    const t = trimSize(format, orientation, doc.custom);
    const unit = sizeDraft.unit;
    onSizeDraft({ w: num(fromMm(t.w, unit)), h: num(fromMm(t.h, unit)), unit });
  }
  /** Changer d'unité garde la même taille (pixels comptés à 300 points par pouce). */
  function changeUnit(unit: SizeUnit) {
    const w = Number(sizeDraft.w.replace(",", ".")), h = Number(sizeDraft.h.replace(",", "."));
    if (!(w > 0 && h > 0)) { setSizeDraft({ ...sizeDraft, unit }); return; }
    onSizeDraft({ w: num(fromMm(toMm(w, sizeDraft.unit), unit)), h: num(fromMm(toMm(h, sizeDraft.unit), unit)), unit });
  }

  const [uploading, setUploading] = useState(false);
  /** Photo d'origine de la dernière photo retouchée (v0.383) : « Photo d'origine » la remet en un clic. */
  const [original, setOriginal] = useState<File | null>(null);
  /**
   * v0.383 : photo retouchée automatiquement (lumière, couleurs, netteté, sans effet filtre) ; « Photo d'origine » renvoie
   * l'originale. Une photo d'origine est envoyée telle quelle (nette à l'impression), réduite à 4 000 px au-delà de 4,8 Mo.
   */
  async function upload(file: File, retouch = true) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("establishmentId", p.establishmentId);
      const sent = retouch ? await retouchePhoto(file) : file;
      setOriginal(retouch && sent !== file ? file : null);
      fd.set("photo", sent.size > 4.8 * 1024 * 1024 ? new File([await reduce(sent)], sent.name, { type: "image/jpeg" }) : sent);
      const r = await uploadPosterPhotoAction(fd);
      if (!r.ok) { setMessage({ tone: "danger", text: r.message }); return; }
      setPhotos((l) => [r.photo, ...l.filter((x) => x.id !== r.photo.id)]);
      setPhotoId(r.photo.id);
      if (style.photo === "aucune") patchStyle({ photo: "cadre" });
      setDirty(true);
    } finally { setUploading(false); }
  }

  async function save(): Promise<boolean> {
    let clean: PosterFields;
    try { clean = parseFields(fields); } catch (e) { setMessage({ tone: "danger", text: (e as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Saisie invalide." }); return false; }
    const r = await savePosterAction(p.id, { template: doc.template, fields: clean, style, photoMediaId: photoId, backgroundId, format, orientation, customSize: format === "libre" ? doc.custom : null, prompt, eventDate: eventDate || null });
    if (r.status === "error") { setMessage({ tone: "danger", text: r.message ?? "Rien n'a été enregistré." }); return false; }
    setDirty(false);
    setMessage({ tone: "success", text: "Affiche enregistrée." });
    return true;
  }

  const pdfUrl = `/affichage/${p.id}/pdf?format=${format}&orientation=${orientation}&fond=${sheet ? 0 : bleed}&traits=${marks ? 1 : 0}${sheet && canSheet ? "&planche=1" : ""}`;
  function downloadPdf() {
    start(async () => {
      if (p.canManage && dirty && !(await save())) return;
      window.location.href = pdfUrl;
    });
  }
  /** Image PNG sans fond perdu : au pixel près en taille libre en pixels, sinon à 150 points par pouce (écran, impression simple). */
  const pxExact = format === "libre" && doc.custom?.unit === "px" ? doc.custom : null;
  function downloadPng() {
    const k = pxExact ? pxExact.w / size.w : 150 / 25.4;
    const c = document.createElement("canvas");
    c.width = pxExact ? Math.round(pxExact.w) : Math.round(size.w * k); c.height = pxExact ? Math.round(pxExact.h) : Math.round(size.h * k);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    paintPoster(ctx, layoutPoster(fields, style, size, { bleed: 0, hasPhoto: !!photo, hasBackground: !!bgImg, hasLogo: !!logoImg }), k, 0, photo, bgImg, logoImg);
    c.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b); a.download = posterFileName(fields.titre || "affiche", format, "png", doc.custom); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/png");
  }

  const ro = !p.canManage;
  const qrText = posterQrText(fields, style);
  const qrChoices = QR_TARGETS.filter((t) => t === "wifi" || t === "lien" || p.links[t as keyof PosterLinks] || style.qr?.cible === t);
  /** Choisir la cible du QR code : l'adresse connue est reprise, « Autre lien » garde l'adresse saisie. */
  function chooseQr(v: string) {
    if (!v) { patchStyle({ qr: undefined }); return; }
    const cible = v as QrTarget;
    const url = cible === "lien" ? (style.qr?.cible === "lien" ? style.qr.url : "") : cible === "wifi" ? "" : p.links[cible as keyof PosterLinks] ?? "";
    patchStyle({ qr: { cible, url } });
  }
  const TABS = [["textes", "Textes"], ["style", "Style"], ["qr", "QR et logo"], ["imprimer", "Imprimer"]] as const;
  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]" data-poster-editor>
      <style>{FONT_FACE_CSS}</style>
      <section className="space-y-3 xl:sticky xl:top-4">
        <div ref={box} className="flex justify-center rounded-[var(--radius-card)] bg-surface-3 p-4 sm:p-6">
          <canvas ref={canvas} className={`max-w-full touch-none shadow-lg ${hover ? "cursor-move" : ""}`} role="img" aria-label={`Aperçu de l'affiche ${fields.titre}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={() => setHover(false)} data-poster-canvas />
        </div>
        {!ro && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>Glissez un texte ou la photo sur l&apos;aperçu pour le déplacer.</span>
            {Object.keys(style.positions ?? {}).length > 0 && <button type="button" className={small} onClick={() => patchStyle({ positions: {} })}>Replacer les textes</button>}
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} /> Repères : <span className="text-[#c42f33]">ligne de coupe</span> et <span className="text-info">marge de sécurité</span> (non imprimés)</label>
        {left.length > 0 && <Alert tone="warning" title="Textes à remplacer">Il reste {left.slice(0, 6).join(", ")}{left.length > 6 ? "…" : ""} sur l&apos;affiche.</Alert>}
        {dpi !== null && dpi < MIN_PRINT_DPI && <Alert tone="warning" title={`Photo un peu petite pour ce format (${dpi} points par pouce)`}>Elle risque d&apos;être floue à l&apos;impression : choisissez une photo plus grande ou un format plus petit (150 points par pouce au minimum, 300 idéalement).</Alert>}
        {message && <Alert tone={message.tone} title={message.text} />}
      </section>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs">
        <div className="flex flex-wrap gap-2 border-b border-border p-3" data-poster-actions>
          {!ro && <button type="button" className={`${small} flex-1 justify-center`} disabled={pending || !dirty} onClick={() => start(async () => { await save(); })} data-poster-save><Save size={16} aria-hidden /> {dirty ? "Enregistrer" : "Enregistrée"}</button>}
          <button type="button" className={`${small} flex-1 justify-center`} disabled={pending} data-poster-formats
            onClick={() => start(async () => { if (p.canManage && dirty && !(await save())) return; router.push(`/affichage/${p.id}/formats`); })}><LayoutGrid size={16} aria-hidden /> Formats</button>
          <button type="button" className={`${primary} flex-1`} disabled={pending} onClick={downloadPdf} data-poster-pdf><FileDown size={16} aria-hidden /> PDF</button>
        </div>
        <div className="flex border-b border-border px-1" role="tablist" aria-label="Réglages de l'affiche">
          {TABS.filter(([t]) => !ro || t === "imprimer").map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-poster-tab={t}
              className={`-mb-px flex-1 border-b-2 px-2 py-2.5 text-[13px] font-semibold transition ${tab === t ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}>{label}</button>
          ))}
        </div>
        <div className="space-y-4 p-4" role="tabpanel">
        {tab === "textes" && !ro && (
          <>
        {!ro && (
          <div className="space-y-2 rounded-[10px] border border-accent/30 bg-accent/5 p-3" data-poster-prompt>
            <Label htmlFor="aff-prompt"><span className="inline-flex items-center gap-1.5"><Sparkles size={15} aria-hidden /> Décrivez votre affiche</span></Label>
            <textarea id="aff-prompt" className={area} rows={3} maxLength={600} value={prompt} onChange={(e) => onPrompt(e.target.value)}
              placeholder="Ex. : soirée match PSG contre OM samedi 21h, pinte à 5 €, fond bleu marine, texte justifié, 30 x 40 cm" />
            {reading.understood.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5" aria-label="Compris dans la phrase">
                {reading.understood.map((u) => <li key={u} className="rounded-full bg-surface px-2 py-0.5 text-xs text-fg ring-1 ring-border">{u}</li>)}
              </ul>
            ) : prompt.trim() ? <p className="text-xs text-muted">Rien de reconnu pour l&apos;instant : essayez un événement, une date, une heure, un prix, une couleur ou une taille.</p> : null}
            <p className="text-xs leading-relaxed text-muted">L&apos;aperçu change à chaque mot. ALTAIR règle le modèle, les textes, la date, les couleurs, l&apos;alignement et la taille ; il ne dessine pas d&apos;image (ajoutez votre photo). Vos retouches à la main restent quand vous modifiez la phrase.</p>
          </div>
        )}
        {POSTER_FIELDS.map((f) => (
          <div key={f} className="space-y-1.5">
            <Label htmlFor={`aff-${f}`}>{FIELD_LABELS[f]}</Label>
            {f === "lignes" || f === "sous_titre" ? (
              <textarea id={`aff-${f}`} className={area} value={fields[f]} readOnly={ro} onChange={(e) => setField(f, e.target.value)} rows={f === "lignes" ? 5 : 2} />
            ) : (
              <Input id={`aff-${f}`} value={fields[f]} readOnly={ro} onChange={(e) => setField(f, e.target.value)} />
            )}
            {fields[f] && !ro && (
              <label className="flex items-center gap-2 text-xs text-muted">
                <span className="w-12 shrink-0">Taille</span>
                <input type="range" min={0.5} max={1.6} step={0.05} value={style.sizes[f]} onChange={(e) => setSize(f, Number(e.target.value))} className="flex-1 accent-[var(--accent)]" aria-label={`Taille : ${FIELD_LABELS[f]}`} />
                <span className="w-10 text-right tabular-nums">{Math.round(style.sizes[f] * 100)} %</span>
              </label>
            )}
          </div>
        ))}
        <div className="space-y-1.5">
          <Label htmlFor="aff-date">Date de l&apos;événement (pour ranger l&apos;affiche)</Label>
          <Input id="aff-date" type="date" value={eventDate} readOnly={ro} onChange={(e) => setEventDate(e.target.value)} />
        </div>
          </>
        )}
        {tab === "style" && !ro && (
          <>
            <div className="grid grid-cols-3 gap-2">
              {(["fond", "texte", "accent"] as const).map((k) => (
                <label key={k} className="flex flex-col gap-1 text-xs text-muted">
                  {k === "fond" ? "Fond" : k === "texte" ? "Texte" : "Accent"}
                  <input type="color" value={style.colors[k]} onChange={(e) => patchStyle({ colors: { ...style.colors, [k]: e.target.value.toLowerCase() } })} className="h-10 w-full cursor-pointer rounded-md border border-border" />
                </label>
              ))}
            </div>
            {p.brand ? (
              !followsBrand(style, p.brand) && <button type="button" className={small} onClick={() => patchStyle(withBrand(style, p.brand!))} data-poster-apply-brand><Palette size={16} aria-hidden /> Ma charte</button>
            ) : <Link href={`/affichage/charte?e=${p.establishmentId}`} className={small}><Palette size={16} aria-hidden /> Créer ma charte</Link>}
            {/* v0.313 : polices en liste déroulante (Jonas : « les polices dans menu déroulant »), chaque nom écrit dans sa police. */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1" data-poster-fonts>
              <div><Label htmlFor="aff-police">Police des textes</Label>
                <Select id="aff-police" value={style.font} onChange={(e) => { if (isPosterFont(e.target.value)) patchStyle({ font: e.target.value }); }}
                  style={{ fontFamily: POSTER_FONTS[style.font].css }} data-font-select>
                  {POSTER_FONT_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.fonts.map((f) => <option key={f} value={f} style={{ fontFamily: POSTER_FONTS[f].css }}>{POSTER_FONTS[f].label}</option>)}
                    </optgroup>
                  ))}
                </Select></div>
              <div data-poster-title-font><Label htmlFor="aff-police-titre">Police du titre</Label>
                <Select id="aff-police-titre" value={style.fontTitre ?? ""} onChange={(e) => { const v = e.target.value; patchStyle({ fontTitre: isPosterFont(v) ? v : undefined }); }}
                  style={{ fontFamily: POSTER_FONTS[style.fontTitre ?? style.font].css }} data-title-font-select>
                  <option value="">Comme les textes</option>
                  {POSTER_FONT_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.fonts.filter((f) => f !== style.font).map((f) => <option key={f} value={f} style={{ fontFamily: POSTER_FONTS[f].css }}>{POSTER_FONTS[f].label}</option>)}
                    </optgroup>
                  ))}
                </Select></div>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Alignement des textes">
              {ALIGNS.map((a) => <button key={a} type="button" className={pill(style.align === a)} aria-pressed={style.align === a} onClick={() => patchStyle({ align: a })}>{ALIGN_LABELS[a]}</button>)}
            </div>
            {(themeBackgrounds.length > 0 || backgroundId) && (
              <div className="space-y-2" data-poster-backgrounds>
                <p className="text-sm font-medium">Fond d&apos;affiche</p>
                <div className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto">
                  <button type="button" onClick={() => { setBackgroundId(null); setDirty(true); }} aria-pressed={!backgroundId}
                    className={`grid aspect-[3/4] place-items-center rounded-[8px] border text-xs ${!backgroundId ? "border-accent ring-2 ring-accent" : "border-border"}`} style={{ background: style.colors.fond, color: style.colors.texte }}>Couleur seule</button>
                  {themeBackgrounds.map((b) => (
                    <button key={b.id} type="button" title={b.title} aria-label={`Fond : ${b.title}`} aria-pressed={backgroundId === b.id} onClick={() => { setBackgroundId(b.id); setDirty(true); }}
                      className={`overflow-hidden rounded-[8px] border ${backgroundId === b.id ? "border-accent ring-2 ring-accent" : "border-border"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={b.thumbUrl} alt="" loading="lazy" className="aspect-[3/4] w-full object-cover" />
                    </button>
                  ))}
                </div>
                {backgroundId && (
                  <label className="flex items-center gap-2 text-xs text-muted">
                    <span className="shrink-0">Voile de couleur</span>
                    <input type="range" min={0} max={0.8} step={0.05} value={style.voile ?? 0.25} onChange={(e) => patchStyle({ voile: Number(e.target.value) })} className="flex-1 accent-[var(--accent)]" aria-label="Voile de couleur sur le fond" />
                    <span className="w-10 text-right tabular-nums">{Math.round((style.voile ?? 0.25) * 100)} %</span>
                  </label>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="aff-photo">Photo (médiathèque)</Label>
              <Select id="aff-photo" value={photoId ?? ""} onChange={(e) => { const v = e.target.value || null; setPhotoId(v); if (v && style.photo === "aucune") patchStyle({ photo: "cadre" }); setDirty(true); }}>
                <option value="">Aucune photo</option>
                {photos.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
              </Select>
              <label className={`${small} w-full cursor-pointer justify-center`}>
                <ImagePlus size={16} aria-hidden /> {uploading ? "Envoi…" : "Ajouter une photo"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
              </label>
              {original && !uploading && (
                <p className="flex items-center justify-between gap-2 text-xs text-muted" data-photo-retouched>
                  <span><Sparkles size={13} className="mr-1 inline" aria-hidden />Retouchée</span>
                  <button type="button" className="font-semibold underline" onClick={() => { const f = original; setOriginal(null); void upload(f, false); }}>Photo d&apos;origine</button>
                </p>
              )}
              {photoId && <div className="flex flex-wrap gap-2">{(["cadre", "fond"] as const).map((m) => <button key={m} type="button" className={pill(style.photo === m)} onClick={() => patchStyle({ photo: m })}>{PHOTO_LABEL[m]}</button>)}</div>}
            </div>
          </>
        )}
        {tab === "qr" && !ro && (
          <div className="space-y-5" data-poster-qr-tab>
            <div className="space-y-1.5" data-poster-qr>
              <Label htmlFor="aff-qr">QR code</Label>
              <Select id="aff-qr" value={style.qr?.cible ?? ""} onChange={(e) => chooseQr(e.target.value)}>
                <option value="">Pas de QR code</option>
                {qrChoices.map((t) => <option key={t} value={t}>{QR_LABELS[t]}</option>)}
              </Select>
              {style.qr?.cible === "lien" && (
                <Input aria-label="Adresse du lien" inputMode="url" placeholder="https://…" value={style.qr.url} maxLength={500} onChange={(e) => patchStyle({ qr: { cible: "lien", url: e.target.value.trim() } })} />
              )}
              {style.qr?.cible === "wifi" && !wifiFromFields(fields) && (
                <p className="text-xs text-warning">Écrivez dans le détail « Réseau | nom du réseau » et « Mot de passe | … » : le QR code connecte le téléphone au Wi-Fi.</p>
              )}
              {style.qr && style.qr.cible !== "wifi" && !qrText && <p className="text-xs text-warning">Ajoutez une adresse qui commence par https:// pour afficher le QR code.</p>}
              {qrText && <p className="text-xs text-muted">Le QR code est imprimé en bas à droite, sur fond blanc pour rester lisible. Testez-le avec votre téléphone avant d&apos;imprimer.</p>}
              {!p.links.avis && <p className="text-xs text-muted">Avis Google : reliez votre fiche ou ajoutez le lien dans <Link href="/reputation/lien" className="font-medium text-accent hover:underline">Carte d&apos;avis</Link> pour le proposer ici.</p>}
            </div>
            <div className="space-y-1.5" data-poster-logo>
              <p className="text-sm font-medium">Logo du restaurant</p>
              {p.logoUrl ? (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!style.logo} onChange={(e) => patchStyle({ logo: e.target.checked })} data-poster-logo-toggle /> Afficher mon logo en bas à gauche</label>
              ) : (
                <p className="text-xs text-muted">Aucun logo enregistré. Ajoutez-le dans <Link href="/reputation/lien" className="font-medium text-accent hover:underline">Carte d&apos;avis</Link> : il sera proposé sur toutes vos affiches.</p>
              )}
            </div>
            <p className="text-xs text-muted">Le QR code et le logo se déplacent aussi sur l&apos;aperçu.</p>
          </div>
        )}
        {(tab === "imprimer" || ro) && (
          <>
        <div className="space-y-1.5">
          <Label htmlFor="aff-format">Format</Label>
          <Select id="aff-format" value={format === "libre" && socialFormat(doc.custom) ? `social:${socialFormat(doc.custom)!.code}` : format} onChange={(e) => chooseFormat(e.target.value)}>
            <optgroup label="À imprimer">{POSTER_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</optgroup>
            <optgroup label="Réseaux sociaux et Google">{SOCIAL_FORMATS.map((f) => <option key={f.code} value={`social:${f.code}`}>{f.label}</option>)}</optgroup>
            <option value="libre">Taille libre (largeur × hauteur)</option>
          </Select>
        </div>
        {format === "libre" ? (
          <div className="space-y-1.5" data-poster-size>
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
              <div><Label htmlFor="aff-w">Largeur</Label><Input id="aff-w" inputMode="decimal" value={sizeDraft.w} onChange={(e) => onSizeDraft({ ...sizeDraft, w: e.target.value })} /></div>
              <span className="pb-2.5 text-muted">×</span>
              <div><Label htmlFor="aff-h">Hauteur</Label><Input id="aff-h" inputMode="decimal" value={sizeDraft.h} onChange={(e) => onSizeDraft({ ...sizeDraft, h: e.target.value })} /></div>
            </div>
            <div className="flex gap-2" role="group" aria-label="Unité">
              {SIZE_UNITS.map((u) => <button key={u} type="button" className={pill(sizeDraft.unit === u)} aria-pressed={sizeDraft.unit === u} onClick={() => changeUnit(u)}>{u === "px" ? "pixels" : u}</button>)}
              <button type="button" className={pill(false)} title="Inverser largeur et hauteur" onClick={() => onSizeDraft({ ...sizeDraft, w: sizeDraft.h, h: sizeDraft.w })}>⇄</button>
            </div>
            {sizeError && <p className="text-xs text-danger">{sizeError}</p>}
            {sizeDraft.unit === "px" && <p className="text-xs text-muted">Image PNG exactement à ces pixels ; le PDF les imprime à {PX_DPI} points par pouce ({num(Math.round(size.w * 10) / 10)} × {num(Math.round(size.h * 10) / 10)} mm).</p>}
          </div>
        ) : (
          <div className="flex gap-2">
            {(["portrait", "paysage"] as const).map((o) => <button key={o} type="button" className={pill(orientation === o)} onClick={() => setOrientation(o)}>{o === "portrait" ? "Portrait" : "Paysage"}</button>)}
          </div>
        )}
        <fieldset className="space-y-1.5" disabled={sheet}>
          <legend className="text-sm font-medium">Fond perdu</legend>
          <div className="flex gap-2">{BLEEDS.map((b) => <button key={b} type="button" className={pill(bleed === b)} onClick={() => setBleed(b)}>{b === 0 ? "Aucun" : `${b} mm`}</button>)}</div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={marks} disabled={sheet} onChange={(e) => setMarks(e.target.checked)} /> Traits de coupe</label>
        {canSheet && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sheet} onChange={(e) => setSheet(e.target.checked)} /> Plusieurs par feuille A4 (imprimante du bureau)</label>}
        <button type="button" className={`${small} w-full justify-center`} onClick={downloadPng}><Download size={16} aria-hidden /> Image PNG{pxExact ? ` (${pxExact.w} × ${pxExact.h} px)` : ""}</button>
        <p className="text-xs leading-relaxed text-muted">PDF prêt pour l&apos;imprimeur : taille finie {num(Math.round(size.w * 10) / 10)} × {num(Math.round(size.h * 10) / 10)} mm{!sheet && bleed ? `, fond perdu de ${bleed} mm` : ""}{!sheet && marks ? ", traits de coupe" : ""}. Le PDF reprend l&apos;affiche enregistrée{p.canManage ? " (enregistrée automatiquement avant le téléchargement)" : ""}.</p>
          </>
        )}
        </div>
      </section>
    </div>
  );
}
