"use client";
/**
 * Ma charte (v0.405) : logo, couleurs, polices et coordonnées, enregistrés une fois pour tout le marketing.
 * Le logo propose ses couleurs tout seul ; l'aperçu montre la même affiche en story, carré et A4.
 */
import { Img } from "@/components/ui/img";
import { startTransition, useActionState, useEffect, useMemo, useState } from "react";
import { Wand2 } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { PosterThumb } from "@/components/affichage/poster-thumb";
import { FONT_FACE_CSS, POSTER_FONTS, POSTER_FONT_GROUPS, initialPoster, isPosterFont, posterTemplate, type PosterFont } from "@/lib/affichage/rules";
import { DECLINAISONS, PREVIEW_FIELDS, paletteFromLogo, withBrand, type BrandKit } from "@/lib/charte/rules";
import { STUDIO_PALETTES, contrastRatio, type StudioFont } from "@/lib/studio/rules";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import type { FormState } from "@/components/ui/action-form";

const idle: FormState = { status: "idle", message: null };
const primaryBtn = "inline-flex h-11 items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";
const swatch = "h-11 w-14 shrink-0 cursor-pointer appearance-none overflow-hidden rounded-[10px] border border-border bg-surface p-1 shadow-xs hover:border-border-strong lg:h-10 [&::-moz-color-swatch]:rounded-md [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0";

export type BrandFormValue = {
  displayName: string | null; handle: string | null; contact: string | null;
  background: string; primary: string; text: string; font: StudioFont;
  posterFont: PosterFont; posterFontTitre: PosterFont | null; configured: boolean;
};

async function logoPixels(url: string): Promise<Uint8ClampedArray | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const k = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return ctx.getImageData(0, 0, c.width, c.height).data;
}

export function BrandForm({ establishmentId, establishmentName, brand, logoUrl, canManage, action: save }: {
  establishmentId: string; establishmentName: string; brand: BrandFormValue; logoUrl: string | null; canManage: boolean;
  action: (p: FormState, f: FormData) => Promise<FormState>;
}) {
  const [v, setV] = useState({
    displayName: brand.displayName ?? "", handle: brand.handle ?? "", contact: brand.contact ?? "",
    background: brand.background, primary: brand.primary, text: brand.text, posterFont: brand.posterFont, posterFontTitre: brand.posterFontTitre ?? "",
  });
  const [logo, setLogo] = useState<{ blob: Blob | null; url: string | null; removed: boolean }>({ blob: null, url: logoUrl, removed: false });
  const [s, action, pending] = useActionState(save, idle);
  const [info, setInfo] = useState<string | null>(null);
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  const shownLogo = logo.removed ? null : logo.url;

  async function fromLogo(url: string) {
    try {
      const px = await logoPixels(url);
      const p = px && paletteFromLogo(px);
      if (p) { set(p); setInfo("Couleurs prises du logo."); } else setInfo("Logo sans couleur : choisissez-les.");
    } catch { setInfo("Logo illisible."); }
  }

  const kit: BrandKit = {
    configured: true, background: v.background, primary: v.primary, text: v.text,
    posterFont: isPosterFont(v.posterFont) ? v.posterFont : "classique", posterFontTitre: isPosterFont(v.posterFontTitre) ? v.posterFontTitre : null, hasLogo: !!shownLogo,
  };
  // Aperçu redessiné seulement quand la charte change vraiment (kit recréé à chaque affichage).
  const kitKey = JSON.stringify(kit);
  const style = useMemo(() => withBrand({ ...initialPoster(posterTemplate("evenement")!).style, photo: "aucune" as const }, JSON.parse(kitKey) as typeof kit), [kitKey]);
  const fields = { ...PREVIEW_FIELDS, pied: v.displayName || establishmentName };
  const ratio = contrastRatio(v.background, v.text);

  // Polices gratuites : chargées pour l'aperçu.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (typeof document === "undefined" || !document.fonts) return;
    const fams = [kit.posterFont, kit.posterFontTitre].filter(Boolean) as PosterFont[];
    Promise.all(fams.map((f) => document.fonts.load(`700 40px ${POSTER_FONTS[f].css}`))).then(() => setTick((t) => t + 1)).catch(() => {});
  }, [kit.posterFont, kit.posterFontTitre]);

  const fontSelect = (id: string, value: string, onChange: (v: string) => void, empty?: string) => (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} style={{ fontFamily: isPosterFont(value) ? POSTER_FONTS[value].css : undefined }}>
      {empty && <option value="">{empty}</option>}
      {POSTER_FONT_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>{g.fonts.map((f) => <option key={f} value={f} style={{ fontFamily: POSTER_FONTS[f].css }}>{POSTER_FONTS[f].label}</option>)}</optgroup>
      ))}
    </Select>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]" data-brand-kit>
      <style>{FONT_FACE_CSS}</style>
      <form className="space-y-5" onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.set("establishmentId", establishmentId);
        for (const [k, x] of Object.entries(v)) fd.set(k, x);
        fd.set("font", brand.font);
        if (logo.removed) fd.set("removeLogo", "1");
        if (logo.blob) fd.set("logo", new File([logo.blob], "logo", { type: logo.blob.type }));
        startTransition(() => action(fd));
      }}>
        <fieldset disabled={!canManage} className="space-y-5">
          <section className="flex flex-wrap items-center gap-4">
            <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-surface-2">
              {shownLogo ? <Img src={shownLogo} alt="Logo" className="max-h-full max-w-full object-contain p-1.5" data-brand-logo /> : <span className="text-xs text-muted">Logo</span>}
            </span>
            <div className="flex flex-wrap gap-2">
              <label className={`${small} cursor-pointer`}>{shownLogo ? "Changer" : "Ajouter mon logo"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-brand-logo-input onChange={async (e) => {
                  const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
                  const blob = f.type === "image/png" && f.size <= 5 * 1024 * 1024 ? f : await shrinkPhoto(f);
                  const url = URL.createObjectURL(blob);
                  setLogo({ blob, url, removed: false });
                  // Automatique : une charte jamais réglée prend les couleurs du logo.
                  if (!brand.configured) void fromLogo(url);
                }} /></label>
              {shownLogo && <button type="button" className={small} onClick={() => void fromLogo(shownLogo)} data-brand-from-logo><Wand2 size={16} aria-hidden />Couleurs du logo</button>}
              {shownLogo && <button type="button" className={small} onClick={() => setLogo({ blob: null, url: null, removed: true })}>Retirer</button>}
            </div>
            {info && <p className="w-full text-xs text-muted" role="status">{info}</p>}
          </section>

          <section className="space-y-2">
            <div className="grid grid-cols-3 gap-3">
              {([["background", "Fond"], ["primary", "Couleur"], ["text", "Texte"]] as const).map(([k, label]) => (
                <div key={k}><Label htmlFor={`br-${k}`}>{label}</Label>
                  <input id={`br-${k}`} type="color" value={v[k]} onChange={(e) => set({ [k]: e.target.value.toLowerCase() })} className={swatch} /></div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5" aria-label="Palettes">{STUDIO_PALETTES.map((p) => (
              <button key={p.label} type="button" title={p.label} aria-label={p.label} onClick={() => set({ background: p.background, primary: p.primary, text: p.text })} className="flex rounded-full border border-border p-0.5 hover:border-border-strong">
                <span className="h-5 w-5 rounded-l-full" style={{ background: p.background }} /><span className="h-5 w-5" style={{ background: p.primary }} /><span className="h-5 w-5 rounded-r-full" style={{ background: p.text }} />
              </button>
            ))}</div>
            {ratio < 4.5 && <Alert tone="warning" title="Texte peu lisible : il passera en noir ou blanc sur les visuels." />}
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><Label htmlFor="br-font-titre">Police des titres</Label>{fontSelect("br-font-titre", v.posterFontTitre, (x) => set({ posterFontTitre: x }), "Comme les textes")}</div>
            <div><Label htmlFor="br-font">Police des textes</Label>{fontSelect("br-font", v.posterFont, (x) => set({ posterFont: x as PosterFont }))}</div>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><Label htmlFor="br-name">Nom</Label><Input id="br-name" value={v.displayName} placeholder={establishmentName} maxLength={60} onChange={(e) => set({ displayName: e.target.value })} /></div>
            <div><Label htmlFor="br-handle">Instagram</Label><Input id="br-handle" value={v.handle} placeholder="@" maxLength={40} onChange={(e) => set({ handle: e.target.value })} /></div>
            <div><Label htmlFor="br-contact">Adresse ou téléphone</Label><Input id="br-contact" value={v.contact} maxLength={80} onChange={(e) => set({ contact: e.target.value })} /></div>
          </section>
        </fieldset>
        {canManage && <button type="submit" className={primaryBtn} disabled={pending} data-brand-save>{pending ? "Enregistrement…" : "Enregistrer"}</button>}
        <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
      </form>

      <div className="min-w-0" data-brand-preview>
        <div className="flex items-end justify-center gap-3 rounded-xl bg-surface-3 p-4">
          {DECLINAISONS.filter((d) => ["story", "carre", "a4"].includes(d.code)).map((d) => (
            <figure key={d.code} className="min-w-0 flex-1 text-center">
              <PosterThumb fields={fields} style={style} format={d.format} custom={d.custom} photo={false} logo={shownLogo} className="mx-auto block max-h-72 w-full shadow-md" />
              <figcaption className="mt-1.5 text-xs text-muted">{d.label}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  );
}
