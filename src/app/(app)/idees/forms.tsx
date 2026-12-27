"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  ImagePlus,
  Lightbulb,
  MessageCircleQuestion,
  PencilRuler,
  Send,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { submitFeedbackAction } from "./actions";
import { textareaClass } from "@/components/feedback/textarea";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { IDLE } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { FEEDBACK_KINDS, type FeedbackKind } from "@/lib/feedback/rules";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { pageZoom } from "@/lib/web/page-zoom";
import { shrinkPhoto } from "@/lib/web/shrink-photo";

const submitKept = sansCoupure(submitFeedbackAction);

const COPY: Record<FeedbackKind, { hue: number; icon: LucideIcon; title: string; example: string; details: string }> = {
  idee: {
    hue: 42,
    icon: Lightbulb,
    title: "Votre idée en une phrase",
    example: "Ex. imprimer le planning de la semaine en grand",
    details: "Comment vous l'utiliseriez au quotidien.",
  },
  modification: {
    hue: 212,
    icon: PencilRuler,
    title: "Ce que vous voulez changer",
    example: "Ex. trier les produits par rayon dans l'inventaire",
    details: "Comment c'est aujourd'hui, comment vous le voulez.",
  },
  probleme: {
    hue: 352,
    icon: TriangleAlert,
    title: "Ce qui ne va pas",
    example: "Ex. la photo du bon de livraison ne s'enregistre pas",
    details: "Ce que vous avez fait, ce qui s'est passé.",
  },
  question: {
    hue: 268,
    icon: MessageCircleQuestion,
    title: "Votre question",
    example: "Ex. comment dupliquer une semaine de planning ?",
    details: "Ce que vous cherchez à faire.",
  },
};

/** Envoi d'une demande : type, une phrase, détails et capture facultatifs, restaurant s'il y en a plusieurs. */
export function SubmitForm({
  pagePath,
  establishments,
  defaultEstablishment,
  defaultKind = "idee",
  defaultTitle = "",
}: {
  pagePath: string | null;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string;
  /** Type et phrase déjà connus (page Aide, écran d'erreur) : la personne n'a plus qu'à compléter. */
  defaultKind?: FeedbackKind | undefined;
  defaultTitle?: string;
}) {
  const [s, dispatch, pending] = useActionState(submitKept, IDLE);
  const [kind, setKind] = useState<FeedbackKind>(defaultKind);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = shot?.url;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const send = useKeptSubmit(s, (fd) => {
    fd.delete("screenshotInput");
    if (shot) fd.set("screenshot", shot.blob, "capture.jpg");
    dispatch(fd);
  });
  // Envoi : le ciel passe en vitesse lumière (lu par `sky-3d.tsx`).
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.closest<HTMLElement>("[data-sky]")?.toggleAttribute("data-warp", pending);
  }, [pending]);
  /** Reflet qui suit la souris sur la vitre. */
  const follow = (e: React.PointerEvent<HTMLFormElement>) => {
    const glass = e.currentTarget.parentElement!,
      r = glass.getBoundingClientRect(),
      z = pageZoom(glass);
    glass.style.setProperty("--mx", `${Math.round((e.clientX - r.left) / z)}px`);
    glass.style.setProperty("--my", `${Math.round((e.clientY - r.top) / z)}px`);
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    setReading(true);
    const blob = await shrinkPhoto(f).finally(() => setReading(false));
    // Format que le navigateur ne sait pas lire, ou image d'origine trop lourde : dit tout de suite, le texte est gardé.
    if (blob === f && (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > 5 * 1024 * 1024))
      return setShotError("Cette image ne peut pas être lue. Choisissez une photo JPEG, PNG ou WebP de moins de 5 Mo.");
    setShotError(null);
    setShot({ blob, url: URL.createObjectURL(blob) });
  };
  const t = COPY[kind];
  return (
    <form ref={form} onPointerMove={follow} action={dispatch} onSubmit={send} className="space-y-5" data-idea-form>
      <input type="hidden" name="pagePath" value={pagePath ?? ""} />
      <fieldset>
        <legend className="sr-only">Type de demande</legend>
        <div className="scene grid grid-cols-2 gap-3 lg:grid-cols-4">
          {FEEDBACK_KINDS.map((k) => {
            const Icon = COPY[k.code].icon;
            return (
              <label
                key={k.code}
                className="tile relative flex cursor-pointer flex-col overflow-hidden"
                style={{ "--hue": COPY[k.code].hue } as React.CSSProperties}
              >
                <input
                  type="radio"
                  name="kind"
                  value={k.code}
                  checked={kind === k.code}
                  onChange={() => setKind(k.code)}
                  className="sr-only"
                />
                <span className="orb relative grid h-12 w-12 place-items-center">
                  <Icon className="relative z-10 text-white" aria-hidden />
                </span>
                <span className="text-body font-semibold text-fg max-[359px]:text-sm">{k.label}</span>
                <span className="text-xs leading-snug text-muted">{k.hint}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="fb-title" required>
          {t.title}
        </Label>
        <Input
          id="fb-title"
          name="title"
          defaultValue={defaultTitle}
          required
          minLength={5}
          maxLength={140}
          className="h-13"
          placeholder={t.example}
        />
      </div>
      <div>
        <Label htmlFor="fb-body">Détails (facultatif)</Label>
        <textarea
          id="fb-body"
          name="body"
          maxLength={4000}
          rows={4}
          className={textareaClass}
          placeholder={t.details}
        />
      </div>
      {establishments.length > 1 ? (
        <div>
          <Label htmlFor="fb-est">Restaurant concerné</Label>
          <Select id="fb-est" name="establishmentId" defaultValue={defaultEstablishment}>
            <option value="">Tous mes restaurants</option>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="establishmentId" value={establishments[0]?.id ?? ""} />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          id="fb-shot"
          name="screenshotInput"
          type="file"
          accept="image/*"
          // Ouvert par le bouton ci-dessous. Masqué pour de bon : « sr-only » gardait une cible de 1 px de large au téléphone.
          className="hidden"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {shot && (
          <Img
            src={shot.url}
            alt="Capture jointe"
            className="h-16 w-16 rounded-btn border border-border object-cover"
          />
        )}
        <button
          type="button"
          className="ghost inline-flex cursor-pointer items-center font-semibold"
          onClick={() => input.current?.click()}
          disabled={reading}
        >
          <ImagePlus className="mr-2 h-4 w-4" aria-hidden />
          {reading ? "Préparation…" : shot ? "Changer l'image" : "Joindre une image"}
        </button>
        {shot && (
          <button
            type="button"
            className="min-h-11 px-1 text-sm text-muted hover:text-danger"
            onClick={() => setShot(null)}
          >
            Retirer
          </button>
        )}
        <button
          type="submit"
          disabled={pending || reading}
          className="launch relative inline-flex cursor-pointer items-center justify-center overflow-hidden font-semibold text-white max-sm:w-full sm:ml-auto"
        >
          <Send className="h-5 w-5" aria-hidden />
          {pending ? "Envoi…" : "Envoyer à ALTAIR"}
        </button>
      </div>
      <div aria-live="polite" className="space-y-2">
        {shotError && <Alert tone="danger" title={shotError} />}
        {s.message && <Alert tone="danger" title={s.message} />}
      </div>
      <p className="text-xs leading-relaxed text-muted">
        Vous, la direction de votre restaurant et l&apos;équipe ALTAIR pouvez la lire.
        {pagePath && " La page d'où vous venez est jointe pour nous aider."}
      </p>
    </form>
  );
}
