"use client";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { STUDIO_FONTS, STUDIO_PALETTES, contrastRatio, layoutVisual, type Brand, type StudioFont } from "@/lib/studio/rules";
import { canvasMeasure, paint } from "@/lib/studio/paint";
import { saveBrandAction, type StudioState } from "../actions";

const idle: StudioState = { status: "idle", message: null };
const primaryBtn = "inline-flex h-11 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-9";
const small = "inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";

export function BrandForm({ establishmentId, brand, establishmentName, logoUrl, canManage }: { establishmentId: string; brand: Brand & { displayName: string | null }; establishmentName: string; logoUrl: string | null; canManage: boolean }) {
  const [v, setV] = useState({ displayName: brand.displayName ?? "", handle: brand.handle ?? "", contact: brand.contact ?? "", background: brand.background, primary: brand.primary, text: brand.text, font: brand.font as StudioFont });
  const [logo, setLogo] = useState<{ blob: Blob | null; url: string | null; removed: boolean }>({ blob: null, url: logoUrl, removed: false });
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [s, action, pending] = useActionState(saveBrandAction, idle);
  const canvas = useRef<HTMLCanvasElement>(null);
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));

  useEffect(() => {
    if (!logo.url || logo.removed) { setImg(null); return; }
    const i = new Image(); i.onload = () => setImg(i); i.src = logo.url;
  }, [logo.url, logo.removed]);

  const preview: Brand = { name: v.displayName || establishmentName, handle: v.handle || null, contact: v.contact || null, background: v.background, primary: v.primary, text: v.text, font: v.font, hasLogo: !!img };
  const ratio = contrastRatio(v.background, v.text);
  const layout = useMemo(() => {
    const c = canvas.current?.getContext("2d");
    return layoutVisual({ content: { template: "plat", data: { name: "Tartare de bœuf au couteau", description: "Frites maison, salade de saison", price: "19.50", badge: "Suggestion du chef" } }, format: "carre", brand: preview, hasPhoto: false, measure: c ? canvasMeasure(c) : (t) => t.length * 10 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(preview)]);
  useEffect(() => {
    const el = canvas.current; if (!el) return;
    el.width = layout.width; el.height = layout.height;
    const c = el.getContext("2d"); if (c) paint(c, layout, { logo: img });
  }, [layout, img]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.set("establishmentId", establishmentId);
        for (const [k, x] of Object.entries(v)) fd.set(k, x);
        if (logo.removed) fd.set("removeLogo", "1");
        if (logo.blob) fd.set("logo", new File([logo.blob], "logo", { type: logo.blob.type }));
        startTransition(() => action(fd));
      }}>
        <fieldset disabled={!canManage} className="space-y-4">
          <div>
            <p className="mb-2 text-[13px] font-medium text-fg/90">Palettes de départ</p>
            <div className="flex flex-wrap gap-2">{STUDIO_PALETTES.map((p) => (
              <button key={p.label} type="button" onClick={() => set({ background: p.background, primary: p.primary, text: p.text })} className={`${small} gap-2`}>
                <span className="flex"><span className="h-4 w-4 rounded-l-full" style={{ background: p.background }} /><span className="h-4 w-4" style={{ background: p.primary }} /><span className="h-4 w-4 rounded-r-full border border-border" style={{ background: p.text }} /></span>{p.label}
              </button>
            ))}</div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {([["background", "Fond"], ["primary", "Couleur principale"], ["text", "Texte"]] as const).map(([k, label]) => (
              <div key={k}><Label htmlFor={`br-${k}`}>{label}</Label>
                <div className="flex items-center gap-2"><input id={`br-${k}`} type="color" value={v[k]} onChange={(e) => set({ [k]: e.target.value })} className="h-11 w-14 shrink-0 cursor-pointer appearance-none overflow-hidden rounded-[10px] border border-border bg-surface p-1 shadow-xs hover:border-border-strong lg:h-10 [&::-moz-color-swatch]:rounded-md [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0" />
                  <span className="min-w-0 truncate font-mono text-xs text-muted">{v[k]}</span></div></div>
            ))}
          </div>
          {ratio < 4.5 && <Alert tone="warning" title="Texte peu lisible">Le texte et le fond sont trop proches (contraste {ratio.toFixed(1).replace(".", ",")} : 1, 4,5 : 1 conseillé). Éclaircissez ou foncez l&apos;une des deux couleurs.</Alert>}
          <div><Label htmlFor="br-font">Police</Label><Select id="br-font" value={v.font} onChange={(e) => set({ font: e.target.value as StudioFont })}>{Object.entries(STUDIO_FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</Select></div>
          <div><Label htmlFor="br-name">Nom affiché</Label><Input id="br-name" value={v.displayName} placeholder={establishmentName} maxLength={60} onChange={(e) => set({ displayName: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="br-handle">Compte Instagram</Label><Input id="br-handle" value={v.handle} placeholder="lesoleildor" maxLength={40} onChange={(e) => set({ handle: e.target.value })} /></div>
            <div><Label htmlFor="br-contact">Contact (adresse, téléphone)</Label><Input id="br-contact" value={v.contact} maxLength={80} onChange={(e) => set({ contact: e.target.value })} /></div>
          </div>
          <div>
            <Label htmlFor="br-logo">Logo</Label>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${small} cursor-pointer`}>{img ? "Changer le logo" : "Choisir un logo"}
                <input id="br-logo" type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async (e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  // Un PNG garde sa transparence ; une photo est réduite.
                  const blob = f.type === "image/png" && f.size <= 5 * 1024 * 1024 ? f : await shrinkPhoto(f);
                  setLogo({ blob, url: URL.createObjectURL(blob), removed: false });
                }} /></label>
              {img && <button type="button" className={small} onClick={() => setLogo({ blob: null, url: null, removed: true })}>Retirer</button>}
            </div>
            <p className="mt-1 text-xs text-muted">PNG à fond transparent conseillé. Sans logo, le nom de l&apos;établissement s&apos;affiche en haut des visuels.</p>
          </div>
        </fieldset>
        {canManage && <button type="submit" className={primaryBtn} disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer la charte"}</button>}
        <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
      </form>
      <div className="min-w-0">
        <p className="mb-2 text-[13px] font-medium text-fg/90">Aperçu</p>
        <canvas ref={canvas} aria-label="Aperçu de la charte" role="img" className="h-auto w-full rounded-xl shadow-pop" style={{ aspectRatio: "1 / 1" }} />
      </div>
    </div>
  );
}
