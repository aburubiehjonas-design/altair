import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MEDIA_SOURCES, listMedia, type MediaSource } from "@/lib/services/marketing/media";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { MediaUploadForm } from "./upload-form";
import { archiveMediaAction, updateMediaAction } from "./actions";

export const metadata: Metadata = { title: "Médiathèque" };
const frDay = (d: Date) =>
  d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" });
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-2.5 text-xs font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2";

export default async function MediathequePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const tag = one(sp.tag),
    source = one(sp.source),
    archived = one(sp.archives) === "1";
  const { items, tags } = await listMedia(s.ctx, { establishmentIds: scope.establishmentIds, tag, source, archived });
  const link = (p: Record<string, string | null>) => {
    const q = new URLSearchParams(
      Object.entries({
        e: scope.selection === "all" ? null : scope.selection,
        tag,
        source,
        archives: archived ? "1" : null,
        ...p,
      }).filter(([, v]) => v) as [string, string][],
    );
    return `/studio/mediatheque${q.size ? `?${q}` : ""}`;
  };
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Croissance"
        title="Médiathèque"
        description="Toutes vos photos au même endroit. Elle se remplit seule : la photo du plat posée sur une fiche technique et chaque photo utilisée dans le Studio y sont rangées, une seule fois par image. Choisissez-les ensuite dans le Studio."
      />
      {manage && (
        <Card className="mb-6">
          <CardTitle hint="JPEG, PNG ou WebP ; une photo de téléphone est réduite avant l'envoi">
            Ajouter une photo
          </CardTitle>
          <MediaUploadForm establishments={scope.establishments.map((e) => ({ id: e.id, name: e.name }))} />
        </Card>
      )}
      <nav aria-label="Filtres" className="mb-5 flex flex-wrap items-center gap-1.5 text-sm">
        <Link
          href={link({ source: null })}
          className={
            source
              ? "rounded-full px-3 py-1 text-meta font-medium text-muted hover:bg-surface-2 hover:text-fg"
              : "rounded-full bg-accent-soft px-3 py-1 text-meta font-semibold text-accent"
          }
        >
          Toutes
        </Link>
        {(Object.keys(MEDIA_SOURCES) as MediaSource[]).map((k) => (
          <Link
            key={k}
            href={link({ source: k })}
            className={
              source === k
                ? "rounded-full bg-accent-soft px-3 py-1 text-meta font-semibold text-accent"
                : "rounded-full px-3 py-1 text-meta font-medium text-muted hover:bg-surface-2 hover:text-fg"
            }
          >
            {MEDIA_SOURCES[k]}
          </Link>
        ))}
        <span className="hidden text-border sm:inline">|</span>
        {tags.slice(0, 20).map((t) => (
          <Link key={t} href={link({ tag: tag === t ? null : t })}>
            <Badge tone={tag === t ? "info" : "neutral"}>#{t}</Badge>
          </Link>
        ))}
        <span className="hidden text-border sm:inline">|</span>
        <Link
          href={link({ archives: archived ? null : "1" })}
          className="rounded-full border border-border bg-surface px-3 py-1 text-meta font-medium text-muted shadow-xs hover:border-border-strong hover:text-fg sm:ml-auto"
        >
          {archived ? "Voir les photos actives" : "Voir les archives"}
        </Link>
      </nav>
      {!items.length ? (
        <EmptyState title={archived ? "Aucune photo archivée" : "Aucune photo pour l'instant"}>
          Posez la photo d&apos;un plat sur sa{" "}
          <Link href="/menus" className="text-accent underline">
            fiche technique
          </Link>{" "}
          ou une photo dans un visuel du{" "}
          <Link href="/studio" className="text-accent underline">
            Studio
          </Link>{" "}
          : elle arrive ici automatiquement.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5" data-media-count={items.length}>
          {items.map((m) => (
            <li
              key={m.id}
              className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs"
              data-media={m.title}
            >
              <Img
                src={`/media/${m.id}`}
                alt={m.title}
                loading="lazy"
                className="aspect-square w-full bg-surface-2 object-cover"
              />
              <div className="space-y-1 p-3 text-xs">
                <p className="truncate text-sm font-medium" title={m.title}>
                  {m.title}
                </p>
                <p className="text-muted">
                  {MEDIA_SOURCES[m.source as MediaSource] ?? m.source}
                  {m.recipeId && m.recipeName ? (
                    <>
                      {" "}
                      ·{" "}
                      <Link href={`/menus/${m.recipeId}`} className="text-accent hover:underline">
                        {m.recipeName}
                      </Link>
                    </>
                  ) : null}
                  {m.establishmentId ? ` · ${estName.get(m.establishmentId) ?? ""}` : ""}
                </p>
                <p className="text-muted">
                  {frDay(m.createdAt)} ·{" "}
                  {m.usedCount
                    ? `utilisée ${m.usedCount} fois${m.lastUsedAt ? `, dernière le ${frDay(m.lastUsedAt)}` : ""}`
                    : "jamais utilisée"}
                </p>
                {m.tags.length > 0 && (
                  <p>
                    {m.tags.map((t) => (
                      <span key={t} className="mr-1 text-muted">
                        #{t}
                      </span>
                    ))}
                  </p>
                )}
                {manage && (
                  <details className="pt-1">
                    <summary className="cursor-pointer text-accent">Modifier</summary>
                    <ActionForm
                      action={updateMediaAction}
                      hidden={{ id: m.id }}
                      submit="Enregistrer"
                      className="mt-2"
                      buttonClass={small}
                    >
                      <Input
                        name="title"
                        defaultValue={m.title}
                        aria-label="Titre"
                        maxLength={120}
                        className="h-8 text-xs"
                      />
                      <Input
                        name="tags"
                        defaultValue={m.tags.join(", ")}
                        aria-label="Mots-clés"
                        className="h-8 text-xs"
                      />
                    </ActionForm>
                    <ActionForm
                      action={archiveMediaAction}
                      hidden={{ id: m.id, archived: m.archivedAt ? "0" : "1" }}
                      submit={m.archivedAt ? "Rétablir" : "Archiver"}
                      className="mt-2"
                      buttonClass={small}
                    />
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
