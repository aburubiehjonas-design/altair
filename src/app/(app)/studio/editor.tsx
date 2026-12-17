"use client";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useLoadedImage } from "@/lib/react/use-loaded-image";
import { useChanged } from "@/lib/react/use-changed";
import { Download, ImagePlus, Plus, Share2, Trash2, Copy } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import {
  STUDIO_FORMATS,
  exportFileName,
  formatPrice,
  layoutVisual,
  missingFields,
  parseContent,
  suggestCaption,
  type Brand,
  type EventContent,
  type MenuContent,
  type PlatContent,
  type ReviewContent,
  type StudioContent,
  type StudioFormat,
  type StudioTemplate,
} from "@/lib/studio/rules";
import { canvasMeasure, paint } from "@/lib/studio/paint";
import { saveVisualAction, type StudioState } from "./actions";

type Recipe = { id: string; name: string; course: string; priceTtc: string | null; photoUrl?: string | null };
type Media = { id: string; title: string; url: string; usedCount: number };
type Review = {
  id: string;
  rating: number;
  author: string | null;
  text: string | null;
  sourceLabel: string;
  reviewedOn: string;
};
export type EditorProps = {
  id: string | null;
  establishmentId: string;
  template: StudioTemplate;
  format: StudioFormat;
  content: StudioContent["data"];
  caption: string | null;
  photoUrl: string | null;
  logoUrl: string | null;
  brand: Brand;
  recipes: Recipe[];
  reviews: Review[];
  media?: Media[];
  canManage: boolean;
  today: string;
};

const area = "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const small =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary =
  "inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-9";
const fr = (v: string | null) => (v ? v.replace(".", ",") : "");
const COURSE: Record<string, string> = {
  entree: "Entrée",
  plat: "Plat",
  dessert: "Dessert",
  boisson: "Boisson",
  preparation: "Préparation",
};
const idle: StudioState = { status: "idle", message: null };

/** Contexte de dessin hors écran, partagé, pour mesurer la largeur des textes (null côté serveur). */
let measuring: CanvasRenderingContext2D | null | undefined;
function measuringContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (measuring === undefined) measuring = document.createElement("canvas").getContext("2d");
  return measuring;
}

export function StudioEditor(p: EditorProps) {
  const [format, setFormat] = useState<StudioFormat>(p.format);
  const [data, setData] = useState<StudioContent["data"]>(p.content);
  const [caption, setCaption] = useState<string | null>(p.caption);
  const [photo, setPhoto] = useState<{ blob: Blob | null; url: string | null; removed: boolean }>({
    blob: null,
    url: p.photoUrl,
    removed: false,
  });
  const [fontsReady, setFontsReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const photoImg = useLoadedImage(photo.url && !photo.removed ? photo.url : null, () =>
    setNotice("La photo n'a pas pu être chargée."),
  );
  const logoImg = useLoadedImage(p.logoUrl);
  const images = useMemo(() => ({ photo: photoImg, logo: logoImg }), [photoImg, logoImg]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [s, action, pending] = useActionState(saveVisualAction, idle);
  if (useChanged(s) && s.status === "success") {
    setPhoto((ph) => ({ blob: null, url: ph.removed ? null : ph.url, removed: false }));
  }

  const content = useMemo<StudioContent>(() => {
    try {
      return parseContent(p.template, data);
    } catch {
      return { template: p.template, data } as StudioContent;
    }
  }, [p.template, data]);
  const parseError = useMemo(() => {
    try {
      parseContent(p.template, data);
      return null;
    } catch (e) {
      return (e as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Saisie invalide";
    }
  }, [p.template, data]);
  const usesPhoto = p.template === "plat" || p.template === "evenement";
  const hasPhoto = usesPhoto && !!images.photo;
  const missing = missingFields(content, hasPhoto);
  const autoCaption = suggestCaption(content, p.brand);
  const finalCaption = caption ?? autoCaption;
  const ready = !missing.length && !parseError;

  useEffect(() => {
    void document.fonts?.ready.then(() => setFontsReady(true));
  }, []);

  const layout = useMemo(() => {
    const c = measuringContext();
    const measure = c ? canvasMeasure(c) : (t: string) => t.length * 10;
    return layoutVisual({
      content,
      format,
      brand: { ...p.brand, hasLogo: p.brand.hasLogo && !!images.logo },
      hasPhoto,
      measure,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fontsReady : recalculer une fois les polices du navigateur prêtes
  }, [content, format, p.brand, hasPhoto, images.logo, fontsReady]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    el.width = layout.width;
    el.height = layout.height;
    const c = el.getContext("2d");
    if (!c) return;
    const id = requestAnimationFrame(() => paint(c, layout, images));
    return () => cancelAnimationFrame(id);
  }, [layout, images]);

  const set = (patch: Partial<StudioContent["data"]>) => setData((d) => ({ ...d, ...patch }) as StudioContent["data"]);
  const toBlob = () =>
    new Promise<Blob | null>((res) => {
      if (canvas.current) canvas.current.toBlob(res, "image/png");
      else res(null);
    });
  const fileName = exportFileName(content, format, p.today);

  async function download() {
    const blob = await toBlob();
    if (!blob) return setNotice("Export impossible sur cet appareil.");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setNotice(`Image ${layout.width} × ${layout.height} enregistrée : ${fileName}.`);
  }
  async function share() {
    const blob = await toBlob();
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: finalCaption });
      } catch {
        /* partage annulé */
      }
    } else
      setNotice(
        "Le partage direct n'est pas disponible sur cet appareil : téléchargez l'image puis publiez-la depuis l'application.",
      );
  }
  async function pickPhoto(f: File | undefined) {
    if (!f) return;
    const blob = await shrinkPhoto(f);
    if (blob.size > 5 * 1024 * 1024) return setNotice("Photo trop lourde : 5 Mo au maximum.");
    setPhoto({ blob, url: URL.createObjectURL(blob), removed: false });
  }

  /** Photo reprise d'ALTAIR (fiche technique, médiathèque) : copiée dans le visuel à l'enregistrement. */
  async function photoFromUrl(url: string) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      setPhoto({ blob, url: URL.createObjectURL(blob), removed: false });
    } catch {
      setNotice("La photo n'a pas pu être chargée.");
    }
  }

  // Photo reprise de la médiathèque à l'ouverture (idée de contenu) : chargée comme une photo choisie, donc enregistrée avec le visuel.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- photo de la fiche technique chargée une fois à l'ouverture
    if (!p.id && p.photoUrl?.startsWith("/media/")) void photoFromUrl(p.photoUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois à l'ouverture d'un visuel créé depuis une photo
  }, []);

  const payload = JSON.stringify({
    id: p.id,
    establishmentId: p.establishmentId,
    template: p.template,
    format,
    content: data,
    caption: caption === null || caption === autoCaption ? null : caption,
  });

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Format">
          {STUDIO_FORMATS.map((f) => (
            <button
              key={f.code}
              type="button"
              onClick={() => setFormat(f.code)}
              aria-pressed={format === f.code}
              data-format={f.code}
              className={`inline-flex h-10 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${format === f.code ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:border-border-strong"}`}
            >
              {f.label}{" "}
              <span className="ml-1 text-muted">
                {f.w}×{f.h}
              </span>
            </button>
          ))}
        </div>
        <div className="flex justify-center rounded-[var(--radius-card)] border border-border bg-surface-2 p-3 sm:p-4">
          <canvas
            ref={canvas}
            data-studio-canvas
            aria-label="Aperçu du visuel"
            role="img"
            className="h-auto max-h-[70vh] w-auto max-w-full rounded-lg shadow-pop"
            style={{ aspectRatio: `${layout.width} / ${layout.height}` }}
          />
        </div>
        {missing.length > 0 && (
          <Alert tone="warning" title={`À compléter avant l'export : ${missing.join(", ")}.`}>
            Les textes pâles de l&apos;aperçu sont des exemples : ils n&apos;apparaissent jamais sur l&apos;image
            exportée.
          </Alert>
        )}
        {parseError && <Alert tone="danger" title={parseError} />}
        {layout.overflow && (
          <Alert tone="info" title="Texte raccourci">
            Un texte est trop long pour ce format : il se termine par « … ». Raccourcissez-le ou choisissez un format
            plus haut.
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primary}
            disabled={!ready}
            onClick={() => void download()}
            data-studio-download
          >
            <Download size={16} aria-hidden /> Télécharger le PNG
          </button>
          <button type="button" className={small} disabled={!ready} onClick={() => void share()}>
            <Share2 size={16} aria-hidden /> Partager
          </button>
        </div>
        {notice && (
          <p className="text-sm text-muted" aria-live="polite">
            {notice}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-5">
        <section className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <h2 className="text-body font-semibold text-fg">Contenu</h2>
          {p.template === "menu_du_jour" && <MenuFields d={data as MenuContent} set={set} recipes={p.recipes} />}
          {p.template === "plat" && (
            <PlatFields
              d={data as PlatContent}
              set={set}
              recipes={p.recipes}
              onRecipePhoto={(url) => {
                if (!images.photo) void photoFromUrl(url);
              }}
            />
          )}
          {p.template === "evenement" && <EventFields d={data as EventContent} set={set} />}
          {p.template === "avis" && <ReviewFields d={data as ReviewContent} set={set} reviews={p.reviews} />}
          {usesPhoto && (
            <div>
              <Label htmlFor="st-photo">Photo{p.template === "evenement" ? " de fond" : ""}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <label className={`${small} cursor-pointer`}>
                  <ImagePlus size={16} aria-hidden /> {images.photo ? "Changer" : "Choisir une photo"}
                  <input
                    id="st-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => void pickPhoto(e.target.files?.[0])}
                  />
                </label>
                {images.photo && (
                  <button
                    type="button"
                    className={small}
                    onClick={() => setPhoto({ blob: null, url: null, removed: true })}
                  >
                    <Trash2 size={16} aria-hidden /> Retirer
                  </button>
                )}
              </div>
              {(p.media?.length ?? 0) > 0 && (
                <div className="mt-2">
                  <Label htmlFor="st-media">Ou dans la médiathèque</Label>
                  <Select
                    id="st-media"
                    value=""
                    onChange={(e) => {
                      const m = p.media!.find((x) => x.id === e.target.value);
                      if (m) void photoFromUrl(m.url);
                    }}
                  >
                    <option value="">Choisir une photo…</option>
                    {p.media!.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                        {m.usedCount ? ` · utilisée ${m.usedCount} fois` : " · jamais utilisée"}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <p className="mt-1 text-xs text-muted">
                Photo prise au téléphone : elle est réduite avant l&apos;envoi et cadrée automatiquement. Le plat
                d&apos;une fiche technique reprend sa photo ; les photos jamais ou le moins récemment utilisées sont
                proposées d&apos;abord pour varier les publications.
              </p>
            </div>
          )}
        </section>

        <section className="space-y-2 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-body font-semibold text-fg">Légende de la publication</h2>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-accent underline"
              onClick={() => void navigator.clipboard?.writeText(finalCaption).then(() => setNotice("Légende copiée."))}
            >
              <Copy size={14} aria-hidden /> Copier
            </button>
          </div>
          <textarea
            aria-label="Légende"
            className={`${area} min-h-40`}
            value={finalCaption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={2200}
          />
          <p className="text-xs text-muted">
            Proposée à partir du contenu, modifiable.{" "}
            {caption !== null && caption !== autoCaption && (
              <button type="button" className="text-accent underline" onClick={() => setCaption(null)}>
                Revenir à la proposition
              </button>
            )}
          </p>
        </section>

        {p.canManage && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData();
              fd.set("payload", payload);
              if (photo.removed) fd.set("removePhoto", "1");
              if (photo.blob)
                fd.set("photo", new File([photo.blob], "photo.jpg", { type: photo.blob.type || "image/jpeg" }));
              startTransition(() => action(fd));
            }}
          >
            <button type="submit" className={primary} disabled={pending}>
              {pending ? "Enregistrement…" : p.id ? "Enregistrer les modifications" : "Enregistrer le visuel"}
            </button>
            <div aria-live="polite">
              {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

type SetFn = (patch: Record<string, unknown>) => void;

function MenuFields({ d, set, recipes }: { d: MenuContent; set: SetFn; recipes: Recipe[] }) {
  const items = d.items ?? [],
    offers = d.offers ?? [];
  const upd = (i: number, patch: Partial<MenuContent["items"][number]>) =>
    set({ items: items.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const updO = (i: number, patch: Partial<MenuContent["offers"][number]>) =>
    set({ offers: offers.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const pickName = (i: number, name: string) => {
    const r = recipes.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    upd(
      i,
      r ? { name, price: items[i]?.price || r.priceTtc, label: items[i]?.label || COURSE[r.course] || null } : { name },
    );
  };
  return (
    <>
      <datalist id="st-recipes">
        {recipes.map((r) => (
          <option key={r.id} value={r.name}>
            {r.priceTtc ? formatPrice(r.priceTtc) : ""}
          </option>
        ))}
      </datalist>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="st-heading">Titre</Label>
          <Input
            id="st-heading"
            value={d.heading ?? ""}
            onChange={(e) => set({ heading: e.target.value })}
            maxLength={40}
          />
        </div>
        <div>
          <Label htmlFor="st-date">Date</Label>
          <Input
            id="st-date"
            value={d.date ?? ""}
            placeholder="Mardi 2 décembre"
            onChange={(e) => set({ date: e.target.value })}
            maxLength={60}
          />
        </div>
      </div>
      <ul className="space-y-3">
        {items.map((it, i) => (
          <li key={i} className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3" data-menu-line={i}>
            <div className="grid grid-cols-[minmax(0,1fr)_2.25rem] gap-2">
              <Input
                aria-label={`Plat ligne ${i + 1}`}
                list="st-recipes"
                value={it.name ?? ""}
                placeholder="Nom du plat"
                onChange={(e) => pickName(i, e.target.value)}
                maxLength={80}
              />
              <button
                type="button"
                aria-label={`Retirer la ligne ${i + 1}`}
                className="inline-flex items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger"
                onClick={() => set({ items: items.filter((_, n) => n !== i) })}
              >
                <Trash2 size={16} />
              </button>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
              <Input
                aria-label={`Catégorie ligne ${i + 1}`}
                value={it.label ?? ""}
                placeholder="Catégorie (Plat)"
                onChange={(e) => upd(i, { label: e.target.value })}
                maxLength={30}
              />
              <Input
                aria-label={`Prix ligne ${i + 1}`}
                inputMode="decimal"
                value={fr(it.price)}
                placeholder="Prix"
                onChange={(e) => upd(i, { price: e.target.value })}
              />
            </div>
            <Input
              aria-label={`Description ligne ${i + 1}`}
              value={it.description ?? ""}
              placeholder="Description (facultatif)"
              onChange={(e) => upd(i, { description: e.target.value })}
              maxLength={140}
            />
          </li>
        ))}
      </ul>
      {items.length < 8 && (
        <button
          type="button"
          className={small}
          onClick={() => set({ items: [...items, { label: null, name: null, description: null, price: null }] })}
        >
          <Plus size={16} aria-hidden /> Ajouter un plat
        </button>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted">Formules</p>
        {offers.map((o, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.25rem] gap-2">
            <Input
              aria-label={`Formule ${i + 1}`}
              value={o.label ?? ""}
              placeholder="Entrée + plat"
              onChange={(e) => updO(i, { label: e.target.value })}
              maxLength={50}
            />
            <Input
              aria-label={`Prix formule ${i + 1}`}
              inputMode="decimal"
              value={fr(o.price)}
              placeholder="Prix"
              onChange={(e) => updO(i, { price: e.target.value })}
            />
            <button
              type="button"
              aria-label={`Retirer la formule ${i + 1}`}
              className="inline-flex items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger"
              onClick={() => set({ offers: offers.filter((_, n) => n !== i) })}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        {offers.length < 3 && (
          <button
            type="button"
            className={small}
            onClick={() => set({ offers: [...offers, { label: null, price: null }] })}
          >
            <Plus size={16} aria-hidden /> Ajouter une formule
          </button>
        )}
      </div>
      <div>
        <Label htmlFor="st-note">Mention en bas</Label>
        <Input
          id="st-note"
          value={d.note ?? ""}
          placeholder="Midi uniquement, du mardi au vendredi"
          onChange={(e) => set({ note: e.target.value })}
          maxLength={140}
        />
      </div>
    </>
  );
}

function PlatFields({
  d,
  set,
  recipes,
  onRecipePhoto,
}: {
  d: PlatContent;
  set: SetFn;
  recipes: Recipe[];
  onRecipePhoto: (url: string) => void;
}) {
  return (
    <>
      {recipes.length > 0 && (
        <div>
          <Label htmlFor="st-recipe">Reprendre une fiche technique</Label>
          <Select
            id="st-recipe"
            value=""
            onChange={(e) => {
              const r = recipes.find((x) => x.id === e.target.value);
              if (r) {
                set({ name: r.name, price: r.priceTtc });
                if (r.photoUrl) onRecipePhoto(r.photoUrl);
              }
            }}
          >
            <option value="">Choisir un plat…</option>
            {recipes
              .filter((r) => r.course !== "preparation")
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.priceTtc ? ` · ${formatPrice(r.priceTtc)}` : ""}
                </option>
              ))}
          </Select>
        </div>
      )}
      <div>
        <Label htmlFor="st-name" required>
          Nom du plat
        </Label>
        <Input id="st-name" value={d.name ?? ""} onChange={(e) => set({ name: e.target.value })} maxLength={80} />
      </div>
      <div>
        <Label htmlFor="st-desc">Description</Label>
        <textarea
          id="st-desc"
          className={area}
          value={d.description ?? ""}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={240}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="st-price">Prix TTC</Label>
          <Input
            id="st-price"
            inputMode="decimal"
            value={fr(d.price)}
            placeholder="18,50"
            onChange={(e) => set({ price: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="st-badge">Bandeau</Label>
          <Input
            id="st-badge"
            value={d.badge ?? ""}
            placeholder="Nouveau"
            onChange={(e) => set({ badge: e.target.value })}
            maxLength={30}
          />
        </div>
      </div>
    </>
  );
}

function EventFields({ d, set }: { d: EventContent; set: SetFn }) {
  return (
    <>
      <div>
        <Label htmlFor="st-title" required>
          Titre
        </Label>
        <Input
          id="st-title"
          value={d.title ?? ""}
          placeholder="Soirée jazz"
          onChange={(e) => set({ title: e.target.value })}
          maxLength={80}
        />
      </div>
      <div>
        <Label htmlFor="st-when" required>
          Date et heure
        </Label>
        <Input
          id="st-when"
          value={d.when ?? ""}
          placeholder="Samedi 13 décembre · 20 h"
          onChange={(e) => set({ when: e.target.value })}
          maxLength={80}
        />
      </div>
      <div>
        <Label htmlFor="st-edesc">Description</Label>
        <textarea
          id="st-edesc"
          className={area}
          value={d.description ?? ""}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={300}
        />
      </div>
      <div>
        <Label htmlFor="st-cta">Bouton</Label>
        <Input
          id="st-cta"
          value={d.cta ?? ""}
          placeholder="Réservez votre table"
          onChange={(e) => set({ cta: e.target.value })}
          maxLength={80}
        />
      </div>
    </>
  );
}

function ReviewFields({ d, set, reviews }: { d: ReviewContent; set: SetFn; reviews: Review[] }) {
  return (
    <>
      {reviews.length > 0 ? (
        <div>
          <Label htmlFor="st-review">Reprendre un avis enregistré</Label>
          <Select
            id="st-review"
            value=""
            onChange={(e) => {
              const r = reviews.find((x) => x.id === e.target.value);
              if (r) set({ text: r.text, author: r.author, rating: r.rating, source: r.sourceLabel });
            }}
          >
            <option value="">Choisir un avis 4 ou 5 ★…</option>
            {reviews.map((r) => (
              <option key={r.id} value={r.id}>
                {r.rating} ★ · {r.author ?? "Anonyme"} · {(r.text ?? "").slice(0, 60)}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <p className="text-xs text-muted">
          Les avis 4 et 5 ★ saisis dans Réputation peuvent être repris ici en un geste.
        </p>
      )}
      <div>
        <Label htmlFor="st-rtext" required>
          Texte de l&apos;avis
        </Label>
        <textarea
          id="st-rtext"
          className={`${area} min-h-28`}
          value={d.text ?? ""}
          onChange={(e) => set({ text: e.target.value })}
          maxLength={600}
        />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor="st-rauthor">Auteur</Label>
          <Input
            id="st-rauthor"
            value={d.author ?? ""}
            onChange={(e) => set({ author: e.target.value })}
            maxLength={60}
          />
        </div>
        <div>
          <Label htmlFor="st-rrating">Note</Label>
          <Select
            id="st-rrating"
            value={String(d.rating ?? 5)}
            onChange={(e) => set({ rating: Number(e.target.value) })}
          >
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} ★
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="st-rsource">Plateforme</Label>
          <Input
            id="st-rsource"
            value={d.source ?? ""}
            onChange={(e) => set({ source: e.target.value })}
            maxLength={40}
          />
        </div>
      </div>
      <p className="text-xs text-muted">
        Seuls le prénom et l&apos;initiale du nom apparaissent sur l&apos;image (« Marie D. »).
      </p>
    </>
  );
}
