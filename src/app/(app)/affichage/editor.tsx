"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Download, FileDown, ImagePlus, Save } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  BLEEDS, FIELD_LABELS, FIELD_MAX, MIN_PRINT_DPI, POSTER_FIELDS, POSTER_FONTS, POSTER_FORMATS, layoutPoster, parseFields, photoDpi, placeholdersLeft,
  posterFileName, printable, sheetLayout, textWidth, trimSize,
  type Bleed, type Orientation, type PhotoMode, type PosterColors, type PosterField, type PosterFields, type PosterFont, type PosterFormat, type PosterOp, type PosterStyle,
} from "@/lib/affichage/rules";
import { savePosterAction, uploadPosterPhotoAction } from "./actions";

type Photo = { id: string; title: string; url: string };
export type PosterEditorProps = {
  id: string; establishmentId: string; fields: PosterFields; style: PosterStyle; photoMediaId: string | null; format: PosterFormat; orientation: Orientation; eventDate: string | null;
  photos: Photo[]; brand: PosterColors; canManage: boolean;
};

const area = "min-h-24 w-full rounded-[10px] border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const pill = (on: boolean) => `inline-flex h-10 items-center rounded-full border px-3 text-sm lg:h-8 ${on ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:border-border-strong"}`;
const PHOTO_LABEL: Record<PhotoMode, string> = { cadre: "Dans un cadre", fond: "En fond", aucune: "Sans photo" };

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/** Peint la mise en page (mm) sur un canvas, `k` pixels par millimètre, avec `pad` mm de fond perdu visibles autour. */
function paintPoster(ctx: CanvasRenderingContext2D, ops: PosterOp[], k: number, pad: number, photo: HTMLImageElement | null) {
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
      case "photo": {
        if (!photo) break;
        const bw = op.w * k, bh = op.h * k, s = Math.max(bw / photo.naturalWidth, bh / photo.naturalHeight);
        const iw = photo.naturalWidth * s, ih = photo.naturalHeight * s;
        ctx.beginPath(); ctx.rect(X(op.x), X(op.y), bw, bh); ctx.clip();
        ctx.drawImage(photo, X(op.x) - (iw - bw) / 2, X(op.y) - (ih - bh) / 2, iw, ih);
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
        ctx.font = `${op.face.bold ? "700" : "400"} ${op.size * k}px ${POSTER_FONTS[op.face.family].css}`;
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
  const [fields, setFields] = useState<PosterFields>(p.fields);
  const [style, setStyle] = useState<PosterStyle>(p.style);
  const [photoId, setPhotoId] = useState<string | null>(p.photoMediaId);
  const [format, setFormat] = useState<PosterFormat>(p.format);
  const [orientation, setOrientation] = useState<Orientation>(p.orientation);
  const [eventDate, setEventDate] = useState<string>(p.eventDate ?? "");
  const [bleed, setBleed] = useState<Bleed>(3);
  const [marks, setMarks] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [guides, setGuides] = useState(true);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [photos, setPhotos] = useState<Photo[]>(p.photos);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(460);

  const size = trimSize(format, orientation);
  const photoUrl = photos.find((x) => x.id === photoId)?.url ?? null;
  const ops = useMemo(() => layoutPoster(fields, style, size, { bleed, hasPhoto: !!photo }), [fields, style, size.w, size.h, bleed, photo]);
  const left = placeholdersLeft(fields);
  const canSheet = !!sheetLayout(format, orientation);
  const photoBox = ops.find((o): o is Extract<PosterOp, { k: "photo" }> => o.k === "photo");
  const dpi = photo && photoBox ? photoDpi({ w: photo.naturalWidth, h: photo.naturalHeight }, { w: photoBox.w, h: photoBox.h }) : null;

  useEffect(() => {
    let live = true;
    if (!photoUrl) { setPhoto(null); return; }
    loadImage(photoUrl).then((img) => { if (live) setPhoto(img); }).catch(() => { if (live) { setPhoto(null); setMessage({ tone: "danger", text: "La photo n'a pas pu être chargée." }); } });
    return () => { live = false; };
  }, [photoUrl]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(Math.min(560, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Aperçu : la zone finie et le fond perdu (pointillés rouges = ligne de coupe, pointillés bleus = marge de sécurité).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const pad = bleed;
    const totalW = size.w + 2 * pad, totalH = size.h + 2 * pad;
    const cssW = boxW, k = cssW / totalW, cssH = totalH * k;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr);
    c.style.width = `${cssW}px`; c.style.height = `${cssH}px`;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    paintPoster(ctx, ops, k, pad, photo);
    if (guides) {
      ctx.save();
      ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      if (pad) { ctx.strokeStyle = "#e0393e"; ctx.strokeRect(pad * k, pad * k, size.w * k, size.h * k); }
      const safe = Math.max(3, Math.min(size.w, size.h) * 0.03);
      ctx.strokeStyle = "#3a8ee6"; ctx.strokeRect((pad + safe) * k, (pad + safe) * k, (size.w - 2 * safe) * k, (size.h - 2 * safe) * k);
      ctx.restore();
    }
  }, [ops, photo, boxW, bleed, guides, size.w, size.h]);

  const setField = (f: PosterField, v: string) => { setFields((x) => ({ ...x, [f]: printable(v).slice(0, FIELD_MAX[f]) })); setDirty(true); };
  const setSize = (f: PosterField, v: number) => { setStyle((s) => ({ ...s, sizes: { ...s.sizes, [f]: v } })); setDirty(true); };
  const patchStyle = (patch: Partial<PosterStyle>) => { setStyle((s) => ({ ...s, ...patch })); setDirty(true); };

  const [uploading, setUploading] = useState(false);
  /** Photo envoyée telle quelle (nette à l'impression) ; réduite à 4 000 px seulement au-delà de 4,8 Mo. */
  async function upload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("establishmentId", p.establishmentId);
      fd.set("photo", file.size > 4.8 * 1024 * 1024 ? new File([await reduce(file)], file.name, { type: "image/jpeg" }) : file);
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
    const r = await savePosterAction(p.id, { fields: clean, style, photoMediaId: photoId, format, orientation, eventDate: eventDate || null });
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
  /** Image PNG à 150 points par pouce (écran, impression simple), sans fond perdu. */
  function downloadPng() {
    const k = 150 / 25.4;
    const c = document.createElement("canvas");
    c.width = Math.round(size.w * k); c.height = Math.round(size.h * k);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    paintPoster(ctx, layoutPoster(fields, style, size, { bleed: 0, hasPhoto: !!photo }), k, 0, photo);
    c.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b); a.download = posterFileName(fields.titre || "affiche", format, "png"); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/png");
  }

  const ro = !p.canManage;
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)_minmax(0,300px)]" data-poster-editor>
      <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
        <h2 className="text-[15px] font-semibold">Textes</h2>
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
          <Input id="aff-date" type="date" value={eventDate} readOnly={ro} onChange={(e) => { setEventDate(e.target.value); setDirty(true); }} />
        </div>
      </section>

      <section className="space-y-3">
        <div ref={box} className="flex justify-center rounded-[var(--radius-card)] bg-surface-3 p-4">
          <canvas ref={canvas} className="max-w-full shadow-lg" role="img" aria-label={`Aperçu de l'affiche ${fields.titre}`} />
        </div>
        <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} /> Repères : <span className="text-[#c42f33]">ligne de coupe</span> et <span className="text-info">marge de sécurité</span> (non imprimés)</label>
        {left.length > 0 && <Alert tone="warning" title="Textes à remplacer">Il reste {left.slice(0, 6).join(", ")}{left.length > 6 ? "…" : ""} sur l&apos;affiche.</Alert>}
        {dpi !== null && dpi < MIN_PRINT_DPI && <Alert tone="warning" title={`Photo un peu petite pour ce format (${dpi} points par pouce)`}>Elle risque d&apos;être floue à l&apos;impression : choisissez une photo plus grande ou un format plus petit (150 points par pouce au minimum, 300 idéalement).</Alert>}
        {message && <Alert tone={message.tone} title={message.text} />}
      </section>

      <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
        {!ro && (
          <>
            <h2 className="text-[15px] font-semibold">Mise en forme</h2>
            <div className="grid grid-cols-3 gap-2">
              {(["fond", "texte", "accent"] as const).map((k) => (
                <label key={k} className="flex flex-col gap-1 text-xs text-muted">
                  {k === "fond" ? "Fond" : k === "texte" ? "Texte" : "Accent"}
                  <input type="color" value={style.colors[k]} onChange={(e) => patchStyle({ colors: { ...style.colors, [k]: e.target.value.toLowerCase() } })} className="h-10 w-full cursor-pointer rounded-md border border-border" />
                </label>
              ))}
            </div>
            <button type="button" className={small} onClick={() => patchStyle({ colors: { ...p.brand } })}>Couleurs de ma charte</button>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(POSTER_FONTS) as PosterFont[]).map((f) => <button key={f} type="button" className={pill(style.font === f)} onClick={() => patchStyle({ font: f })}>{POSTER_FONTS[f].label}</button>)}
              <button type="button" className={pill(style.align === "centre")} onClick={() => patchStyle({ align: "centre" })}>Centré</button>
              <button type="button" className={pill(style.align === "gauche")} onClick={() => patchStyle({ align: "gauche" })}>À gauche</button>
            </div>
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
              {photoId && <div className="flex flex-wrap gap-2">{(["cadre", "fond"] as const).map((m) => <button key={m} type="button" className={pill(style.photo === m)} onClick={() => patchStyle({ photo: m })}>{PHOTO_LABEL[m]}</button>)}</div>}
            </div>
            <button type="button" className={`${primary} w-full`} disabled={pending || !dirty} onClick={() => start(async () => { await save(); })}><Save size={16} aria-hidden /> {dirty ? "Enregistrer" : "Enregistrée"}</button>
          </>
        )}

        <h2 className="pt-2 text-[15px] font-semibold">Imprimer</h2>
        <div className="space-y-1.5">
          <Label htmlFor="aff-format">Format</Label>
          <Select id="aff-format" value={format} onChange={(e) => { setFormat(e.target.value as PosterFormat); setDirty(true); }}>
            {POSTER_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}
          </Select>
        </div>
        <div className="flex gap-2">
          {(["portrait", "paysage"] as const).map((o) => <button key={o} type="button" className={pill(orientation === o)} onClick={() => { setOrientation(o); setDirty(true); }}>{o === "portrait" ? "Portrait" : "Paysage"}</button>)}
        </div>
        <fieldset className="space-y-1.5" disabled={sheet}>
          <legend className="text-sm font-medium">Fond perdu</legend>
          <div className="flex gap-2">{BLEEDS.map((b) => <button key={b} type="button" className={pill(bleed === b)} onClick={() => setBleed(b)}>{b === 0 ? "Aucun" : `${b} mm`}</button>)}</div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={marks} disabled={sheet} onChange={(e) => setMarks(e.target.checked)} /> Traits de coupe</label>
        {canSheet && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sheet} onChange={(e) => setSheet(e.target.checked)} /> Plusieurs par feuille A4 (imprimante du bureau)</label>}
        <button type="button" className={`${primary} w-full`} disabled={pending} onClick={downloadPdf} data-poster-pdf><FileDown size={16} aria-hidden /> Télécharger le PDF</button>
        <button type="button" className={`${small} w-full justify-center`} onClick={downloadPng}><Download size={16} aria-hidden /> Image PNG</button>
        <p className="text-xs leading-relaxed text-muted">PDF prêt pour l&apos;imprimeur : taille finie {size.w} × {size.h} mm{!sheet && bleed ? `, fond perdu de ${bleed} mm` : ""}{!sheet && marks ? ", traits de coupe" : ""}. Le PDF reprend l&apos;affiche enregistrée{p.canManage ? " (enregistrée automatiquement avant le téléchargement)" : ""}.</p>
      </section>
    </div>
  );
}
