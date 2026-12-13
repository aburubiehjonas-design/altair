"use client";
/**
 * Un visuel, tous les formats (v0.383) : la même affiche remise en page pour la story, le carré, le portrait,
 * Facebook, Google et l'impression (A4, A6). Les textes se recalent seuls ; chaque image sort au pixel près.
 * « Vers Google » range l'image dans Mes photos Google (elle partira avec une actualité).
 */
import { useEffect, useRef, useState } from "react";
import { Check, Download, FileDown, Send } from "lucide-react";
import { FONT_FACE_CSS, POSTER_FONTS, cssWeight, fontFile, layoutPoster, type PosterFields, type PosterFont, type PosterStyle } from "@/lib/affichage/rules";
import { DECLINAISONS, declinaisonFileName, declinaisonPixels, declinaisonSize, type Declinaison } from "@/lib/charte/rules";
import { loadImage, paintPoster } from "../../editor";
import { uploadGooglePhotoAction } from "../../../reputation/photos/actions";

const small = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";

type Images = { photo: HTMLImageElement | null; bg: HTMLImageElement | null; logo: HTMLImageElement | null };

function render(d: Declinaison, fields: PosterFields, style: PosterStyle, img: Images, maxSide?: number): HTMLCanvasElement {
  const size = declinaisonSize(d), px = declinaisonPixels(d);
  const k0 = px.w / size.w, k = maxSide ? Math.min(k0, maxSide / Math.max(size.w, size.h)) : k0;
  const c = document.createElement("canvas");
  c.width = Math.round(size.w * k); c.height = Math.round(size.h * k);
  const ctx = c.getContext("2d");
  if (ctx) paintPoster(ctx, layoutPoster(fields, style, size, { bleed: 0, hasPhoto: !!img.photo, hasBackground: !!img.bg, hasLogo: !!img.logo }), k, 0, img.photo, img.bg, img.logo);
  return c;
}
const toBlob = (c: HTMLCanvasElement, type = "image/png") => new Promise<Blob | null>((res) => c.toBlob(res, type, 0.92));

export function FormatsBoard(p: {
  id: string; establishmentId: string; title: string; fields: PosterFields; style: PosterStyle;
  photoUrl: string | null; bgUrl: string | null; logoUrl: string | null; canManage: boolean;
}) {
  const [img, setImg] = useState<Images | null>(null);
  const [sent, setSent] = useState<Record<string, "envoi" | "ok" | string>>({});
  const [busyAll, setBusyAll] = useState(false);

  useEffect(() => {
    let live = true;
    const opt = (u: string | null) => (u ? loadImage(u).catch(() => null) : Promise.resolve(null));
    const fams = [...new Set([p.style.font, p.style.fontTitre].filter(Boolean))] as PosterFont[];
    const faces = fams.flatMap((family) => [false, true].map((bold) => ({ family, bold }))).filter((f) => fontFile(f));
    const fonts = typeof document !== "undefined" && document.fonts ? Promise.all(faces.map((f) => document.fonts.load(`${cssWeight(f)} 40px ${POSTER_FONTS[f.family].css}`))).catch(() => null) : Promise.resolve(null);
    Promise.all([opt(p.photoUrl), opt(p.bgUrl), opt(p.style.logo ? p.logoUrl : null), fonts]).then(([photo, bg, logo]) => { if (live) setImg({ photo, bg, logo }); });
    return () => { live = false; };
  }, [p.photoUrl, p.bgUrl, p.logoUrl, p.style]);

  async function download(d: Declinaison) {
    if (!img) return;
    const b = await toBlob(render(d, p.fields, p.style, img));
    if (!b) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = declinaisonFileName(p.title, d.code); a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function downloadAll() {
    setBusyAll(true);
    try { for (const d of DECLINAISONS) { await download(d); await new Promise((r) => setTimeout(r, 350)); } } finally { setBusyAll(false); }
  }
  async function toGoogle(d: Declinaison) {
    if (!img) return;
    setSent((x) => ({ ...x, [d.code]: "envoi" }));
    const b = await toBlob(render(d, p.fields, p.style, img), "image/jpeg");
    if (!b) { setSent((x) => ({ ...x, [d.code]: "Image impossible à créer." })); return; }
    const f = new FormData();
    f.set("establishmentId", p.establishmentId);
    f.set("photo", new File([b], declinaisonFileName(p.title, d.code).replace(/\.png$/, ".jpg").replace(/-google\.jpg$/, ".jpg"), { type: "image/jpeg" }));
    const r = await uploadGooglePhotoAction(f).catch(() => ({ ok: false as const, message: "Envoi interrompu." }));
    setSent((x) => ({ ...x, [d.code]: r.ok ? "ok" : r.message }));
  }

  return (
    <div data-formats-board>
      <style>{FONT_FACE_CSS}</style>
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={!img || busyAll} onClick={() => void downloadAll()} data-formats-all><Download size={16} aria-hidden />{busyAll ? "Téléchargement…" : "Tout télécharger"}</button>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {DECLINAISONS.map((d) => {
          const px = declinaisonPixels(d), st = sent[d.code];
          return (
            <figure key={d.code} className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs" data-format-card={d.code}>
              <div className="flex aspect-[9/14] items-center justify-center bg-surface-3 p-3">
                {img ? <Preview d={d} fields={p.fields} style={p.style} img={img} /> : <span className="text-xs text-muted">…</span>}
              </div>
              <figcaption className="flex flex-1 flex-col gap-2 border-t border-border p-3">
                <span className="text-[13px] font-semibold">{d.label}<span className="block text-xs font-normal text-muted">{d.hint} · {px.w} × {px.h}</span></span>
                <div className="mt-auto flex flex-wrap gap-1.5">
                  <button type="button" className={`${small} flex-1`} disabled={!img} onClick={() => void download(d)} aria-label={`Image ${d.label}`} data-format-png={d.code}><Download size={15} aria-hidden />PNG</button>
                  {!d.png && <a className={`${small} flex-1`} href={`/affichage/${p.id}/pdf?format=${d.format}&orientation=portrait&fond=3&traits=1`} aria-label={`PDF ${d.label}`}><FileDown size={15} aria-hidden />PDF</a>}
                  {d.code === "google" && p.canManage && (
                    st === "ok" ? <a href={`/reputation/photos?e=${p.establishmentId}`} className={`${small} w-full text-success`} data-format-google-ok><Check size={15} aria-hidden />Dans Mes photos</a>
                      : <button type="button" className={`${small} w-full`} disabled={!img || st === "envoi"} onClick={() => void toGoogle(d)} data-format-google><Send size={15} aria-hidden />{st === "envoi" ? "Envoi…" : "Vers Google"}</button>
                  )}
                </div>
                {st && st !== "ok" && st !== "envoi" && <p className="text-xs text-danger" role="alert">{st}</p>}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}

function Preview({ d, fields, style, img }: { d: Declinaison; fields: PosterFields; style: PosterStyle; img: Images }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const c = render(d, fields, style, img, 520);
    c.className = "max-h-full max-w-full shadow-md";
    c.setAttribute("data-format-canvas", d.code);
    el.replaceChildren(c);
  }, [d, fields, style, img]);
  return <div ref={ref} className="flex h-full w-full items-center justify-center [&>canvas]:max-h-full [&>canvas]:max-w-full" role="img" aria-label={`Aperçu ${d.label}`} />;
}
