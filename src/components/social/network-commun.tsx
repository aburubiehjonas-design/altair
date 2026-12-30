/** Morceaux communs aux écrans Instagram et Facebook. */
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import { facebookTexte } from "@/lib/social/en-ligne";
import { requestNow } from "@/lib/request-now";
import type { listPosts } from "@/lib/services/marketing/social";
import { addDaysIso, type SocialNetwork } from "@/lib/social/rules";

/** Texte tel qu'il est sur ce réseau : celui de Facebook a pu être corrigé après la parution. */
export const texteSur = (p: Parameters<typeof facebookTexte>[0], n: string) =>
  n === "facebook" ? facebookTexte(p) : p.caption;

export const LABEL: Record<SocialNetwork, string> = { instagram: "Instagram", facebook: "Facebook" };
export const base = (n: SocialNetwork) => `/${n}`;
export const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
export const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10";

export function monday(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  return addDaysIso(day, -((d.getUTCDay() + 6) % 7));
}

export type Post = Awaited<ReturnType<typeof listPosts>>[number];
export const thumbUrl = (p: Post) =>
  p.kind === "reel"
    ? null
    : p.mediaIds.length
      ? `/media/${p.mediaIds[0]}?vignette=1`
      : p.hasImage
        ? `/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`
        : null;

export function Thumb({ p }: { p: Post }) {
  const src = thumbUrl(p);
  if (p.kind === "reel")
    return (
      <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-surface-3 text-center text-xs font-semibold text-muted">
        Vidéo
      </span>
    );
  return src ? (
    <PhotoOuMot src={src} alt="" className="aspect-square w-full rounded-lg object-cover" loading="lazy" />
  ) : (
    <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-surface-3 text-center text-xs text-muted">
      image à préparer
    </span>
  );
}

/** Heure déjà passée. */
export const isLate = (p: Post) => p.scheduledAt.getTime() < requestNow().getTime();
