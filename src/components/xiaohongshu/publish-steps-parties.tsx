"use client";
/** Étapes de la publication Xiaohongshu (`publish-steps.tsx`) : photos, site officiel, texte, titre, premier commentaire. */
import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { Button, buttonClass } from "@/components/ui/primitives";
import { CREATOR_SITE, FIRST_COMMENT, FIRST_COMMENT_FR } from "@/lib/xiaohongshu/rules";
import type { EtatXhs, PublicationXhs } from "./publish-steps-etat";

type Etape = { k: string; title: string; hint: ReactNode; action: ReactNode };

function EnregistrerPhotos({ photos, mark }: { photos: string[]; mark: EtatXhs["mark"] }) {
  return (
    <span className="flex flex-wrap gap-2">
      {photos.map((u, i) => (
        <a
          key={u}
          href={u}
          download={`xiaohongshu-${i + 1}.jpg`}
          onClick={() => mark("photos")}
          className={cn(buttonClass("secondary"), "pointer-coarse:h-11")}
        >
          {photos.length > 1 ? `Photo ${i + 1}` : "Enregistrer la photo"}
        </a>
      ))}
    </span>
  );
}

function etapePhotos({ share, sharePhotos, mark }: EtatXhs, photos: string[]): Etape {
  const saveLinks = <EnregistrerPhotos photos={photos} mark={mark} />;
  return {
    k: "photos",
    title: share ? "Partager les photos" : "Enregistrer les photos",
    hint: share
      ? "Le texte est copié en même temps. Choisissez Xiaohongshu dans la liste. S'il n'y est pas, enregistrez les photos."
      : "Déjà recadrées en 1080 × 1440.",
    action: share ? (
      <span className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void sharePhotos()}>
          {photos.length > 1 ? `Partager ${photos.length} photos` : "Partager la photo"}
        </Button>
        {saveLinks}
      </span>
    ) : (
      saveLinks
    ),
  };
}

const etapeSite = (mark: EtatXhs["mark"]): Etape => ({
  k: "site",
  title: "Ouvrir la page de publication officielle",
  hint: "creator.xiaohongshu.com. Vérifiez que vous êtes sur le bon compte.",
  action: (
    <a
      href={CREATOR_SITE}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => mark("site")}
      className={buttonClass("secondary")}
    >
      Ouvrir
    </a>
  ),
});

const etapeTexte = ({ showText, copy }: EtatXhs, text: string): Etape => ({
  k: "texte",
  title: "Coller le texte et les hashtags",
  hint: (
    <>
      Touchez ensuite chaque hashtag dans la liste proposée, pour qu&apos;il compte.
      {showText && (
        <span
          lang="zh"
          data-xhs-text
          className="mt-2 block rounded-lg bg-surface-2 p-3 whitespace-pre-line text-fg select-text"
        >
          {text}
        </span>
      )}
    </>
  ),
  action: (
    <Button type="button" variant="secondary" onClick={() => void copy(text, "texte", "Texte copié.")}>
      Copier le texte
    </Button>
  ),
});

const etapeTitre = ({ copy }: EtatXhs, title: string): Etape => ({
  k: "titre",
  title: "Coller le titre, puis Publier",
  hint: <span lang="zh">{title}</span>,
  action: (
    <Button type="button" variant="secondary" onClick={() => void copy(title, "titre", "Titre copié.")}>
      Copier le titre
    </Button>
  ),
});

const etapeCommentaire = ({ copy }: EtatXhs): Etape => ({
  k: "commentaire",
  title: "Ajouter le premier commentaire, si vous voulez",
  hint: (
    <>
      <span lang="zh">{FIRST_COMMENT}</span> ({FIRST_COMMENT_FR})
    </>
  ),
  action: (
    <Button
      type="button"
      variant="secondary"
      onClick={() => void copy(FIRST_COMMENT, "commentaire", "Commentaire copié.")}
    >
      Copier
    </Button>
  ),
});

/** Au téléphone, l'application Xiaohongshu s'ouvre par le partage : pas d'étape « site officiel ». */
export const etapesXhs = (e: EtatXhs, p: PublicationXhs): Etape[] => [
  etapePhotos(e, p.photos),
  ...(e.phone ? [] : [etapeSite(e.mark)]),
  etapeTexte(e, p.text),
  etapeTitre(e, p.title),
  etapeCommentaire(e),
];

export function EtapeXhs({ s, i, fait }: { s: Etape; i: number; fait: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      <span
        aria-hidden
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
          fait ? "bg-success/15 text-success" : "bg-accent-soft text-accent",
        )}
      >
        {fait ? "✓" : i + 1}
      </span>
      <div className="min-w-0 flex-1 basis-52">
        <h2 className="text-sm font-semibold">
          {s.title}
          {fait && <span className="sr-only"> (fait)</span>}
        </h2>
        <p className="mt-0.5 text-sm text-muted wrap-anywhere">{s.hint}</p>
      </div>
      <div className="max-sm:w-full max-sm:pl-12">{s.action}</div>
    </li>
  );
}

export function FinXhs({
  e,
  confirmOnly,
  canSchedule,
}: { e: EtatXhs } & Pick<PublicationXhs, "confirmOnly" | "canSchedule">) {
  const { busy, finish } = e;
  return (
    <div className="mt-4 flex flex-wrap gap-2 max-sm:flex-col">
      <Button type="button" disabled={busy} onClick={() => finish("publiee")}>
        C&apos;est publié
      </Button>
      {confirmOnly && (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("pas_parue")}>
          Non, pas encore
        </Button>
      )}
      {!confirmOnly && canSchedule && (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("programmee")}>
          C&apos;est programmé là-bas
        </Button>
      )}
      {!confirmOnly && (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("plus_tard")}>
          Me le rappeler dans une heure
        </Button>
      )}
    </div>
  );
}
