import { useState } from "react";
import Link from "next/link";
import { trouveMots } from "@/lib/format/sans-accent";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import { cn } from "@/components/ui/cn";
import { Card, CardTitle, Input, Label, buttonClass } from "@/components/ui/primitives";
import { StagedRows } from "@/components/ui/staged-rows";
import { BODY_MAX, PHOTOS_MAX, TITLE_MAX, fullText, len } from "@/lib/xiaohongshu/rules";
import { area, chip, type ComposerProps } from "./composer-commun";
import type { Redaction } from "./composer-etat";

type Props = { r: Redaction; p: ComposerProps };

/** Photos, dans l'ordre où elles sont choisies. */
export function CartePhotos({ r, p }: Props) {
  const { media, setMedia } = r;
  const { photos, photosTotal, establishmentId } = p;
  const known = new Set(photos.map((p) => p.id));
  const [q, setQ] = useState("");
  const allPhotos = [
    ...media.filter((id) => !known.has(id)).map((id) => ({ id, title: null, recipeId: null, used: true })),
    ...photos,
  ];
  // Les photos déjà choisies restent à l'écran pendant une recherche : elles partiront aussi.
  const shownPhotos = q.trim() ? allPhotos.filter((p) => media.includes(p.id) || trouveMots(p.title, q)) : allPhotos;
  return (
    <Card>
      <CardTitle hint={`${media.length} choisie${media.length > 1 ? "s" : ""}, ${PHOTOS_MAX} au plus`}>
        Photos
      </CardTitle>
      {allPhotos.length > 12 && (
        <Input
          type="search"
          aria-label="Chercher une photo"
          placeholder="Nom de la photo ou du plat"
          enterKeyHint="search"
          maxLength={80}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
          className="mb-3 w-full sm:max-w-sm"
          data-xhs-photo-search
        />
      )}
      {q.trim() && !shownPhotos.some((p) => trouveMots(p.title, q)) && (
        <p className="mb-3 text-sm text-muted" role="status">
          Aucune photo à ce nom{photosTotal > photos.length ? ` parmi les ${photos.length} proposées` : ""}.
        </p>
      )}
      {allPhotos.length ? (
        <div className="grid max-h-96 grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2 overflow-y-auto p-0.5">
          <StagedRows
            first={40}
            rows={shownPhotos.map((p, i) => {
              const rank = media.indexOf(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={rank >= 0}
                  aria-label={`${p.title ?? `Photo ${i + 1}`}${p.used ? ", déjà utilisée" : ""}`}
                  title={p.title ?? undefined}
                  disabled={rank < 0 && media.length >= PHOTOS_MAX}
                  onClick={() => setMedia(rank >= 0 ? media.filter((x) => x !== p.id) : [...media, p.id])}
                  className={cn(
                    "relative aspect-3/4 overflow-hidden rounded-lg border-2 bg-surface-3 disabled:opacity-50",
                    rank >= 0 ? "border-accent" : "border-transparent hover:border-border-strong",
                  )}
                >
                  <PhotoOuMot
                    src={`/media/${p.id}?vignette=1`}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  {rank >= 0 && (
                    <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-white">
                      {rank + 1}
                    </span>
                  )}
                </button>
              );
            })}
          />
        </div>
      ) : (
        <p className="text-sm">
          Aucune photo pour l&apos;instant.{" "}
          <Link href={`/instagram/photos?e=${establishmentId}`} className="text-accent underline">
            Ajouter dans Mes photos
          </Link>
        </p>
      )}
      {photosTotal > photos.length && (
        <p className="mt-3 text-sm text-muted">
          {photos.length} photos proposées : les plus récentes et celles de vos plats.
        </p>
      )}
      <p className="mt-3 text-sm text-muted">
        ALTAIR recadre chaque photo en 1080 × 1440, le format conseillé. La photo n° 1 sert de couverture.
      </p>
    </Card>
  );
}

/** Titre et texte chinois, avec ce qu'ils disent en français. */
export function CarteTexte({ r }: Pick<Props, "r">) {
  const { proposal, edited, title, setTitle, body, setBody, tags } = r;
  const french = edited ? "" : proposal.fr;
  return (
    <Card>
      <CardTitle
        action={
          edited ? (
            <button
              type="button"
              className={buttonClass("secondary", "sm")}
              onClick={() => {
                setTitle(proposal.title);
                setBody(proposal.body);
              }}
            >
              Revenir au texte proposé
            </button>
          ) : undefined
        }
      >
        Texte en chinois
      </CardTitle>
      <Label htmlFor="xhs-title">
        Titre ({len(title)} sur {TITLE_MAX})
      </Label>
      <Input id="xhs-title" lang="zh" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        <div>
          <Label htmlFor="xhs-body">
            Texte ({len(fullText(body, tags))} sur {BODY_MAX}, hashtags compris)
          </Label>
          <textarea
            id="xhs-body"
            lang="zh"
            rows={9}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className={area}
          />
        </div>
        <div className="rounded-lg bg-surface-2 px-4 py-3 text-sm xl:mt-6" data-xhs-french>
          <p className="font-semibold">{french ? "Ce que dit le texte, en français" : "Texte chinois modifié"}</p>
          <p className="mt-1 whitespace-pre-line leading-relaxed">
            {french || "La traduction ne suit plus. Faites relire votre version, ou choisissez de nouveau un sujet."}
          </p>
        </div>
      </div>
    </Card>
  );
}

/** Hashtags proposés pour le sujet. */
export function CarteHashtags({ r }: Pick<Props, "r">) {
  const { proposal, tags, setTags } = r;
  return (
    <Card>
      <CardTitle hint={`${tags.length} choisi${tags.length > 1 ? "s" : ""}, 3 à 5 conseillés`}>Hashtags</CardTitle>
      <div className="flex flex-wrap gap-2">
        {proposal.tags.map((t) => {
          const on = tags.includes(t.zh);
          return (
            <button
              key={t.zh}
              type="button"
              aria-pressed={on}
              className={chip(on)}
              onClick={() => setTags(on ? tags.filter((x) => x !== t.zh) : [...tags, t.zh])}
            >
              <span lang="zh" className="font-semibold">
                {t.zh}
              </span>
              {t.fr && <span className="text-xs">{t.fr}</span>}
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/** Jour et heure du rappel. */
export function CarteQuand({ r, p }: Props) {
  const { day, setDay, time, setTime } = r;
  return (
    <Card>
      <CardTitle>Quand ?</CardTitle>
      <div className="grid max-w-md grid-cols-2 gap-3">
        <div>
          <Label htmlFor="xhs-day">Jour</Label>
          <Input id="xhs-day" type="date" min={p.today} value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="xhs-time">Heure de Paris</Label>
          <Input id="xhs-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      <p className="mt-3 text-sm text-muted">
        À cette heure, votre téléphone sonne avec la publication prête. Xiaohongshu ne laisse pas un logiciel publier à
        votre place.
      </p>
    </Card>
  );
}
