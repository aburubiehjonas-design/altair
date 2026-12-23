import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getGooglePostSettings, googlePhotoLibrary } from "@/lib/services/marketing/google-posts";
import { nombre } from "@/lib/format/nombre";
import { nextThenNewest, photoPage } from "@/lib/social/photo-order";
import { ActionForm } from "@/components/ui/action-form";
import { Pager } from "@/components/ui/pager";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveGooglePhotoAction, renameGooglePhotoAction } from "./actions";
import { GooglePhotoUpload } from "./upload";

export const metadata: Metadata = { title: "Mes photos pour Google" };
export const dynamic = "force-dynamic";
const small =
  "inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold hover:bg-surface-2";
const fmt = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Paris",
});

export default async function GooglePhotosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const [lib, st] = await Promise.all([googlePhotoLibrary(s.ctx, est.id), getGooglePostSettings(s.ctx, est.id)]);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const { items, page, pages } = photoPage(nextThenNewest(lib.photos), sp.p);
  const tab = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Mes photos"
        description="Déposez vos photos (par exemple 20) : ALTAIR les joint à vos actualités Google, une par actualité, sans jamais reprendre la même avant d'avoir utilisé toutes les autres."
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {scope.establishments.map((e) => (
            <Link
              key={e.id}
              href={`/reputation/photos?e=${e.id}`}
              aria-current={e.id === est.id ? "page" : undefined}
              className={tab(e.id === est.id)}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}
      {!st.srcPhotos && (
        <div className="mb-4">
          <Alert tone="warning" title="Photos désactivées dans le rythme des actualités.">
            <Link href={`/reputation/actualites/reglages?e=${est.id}`} className="underline">
              Cocher « Mes photos »
            </Link>
          </Alert>
        </div>
      )}
      {!st.enabled && (
        <div className="mb-4">
          <Alert tone="info" title="Préparation automatique des actualités coupée.">
            Choisissez la fréquence dans{" "}
            <Link href={`/reputation/actualites/reglages?e=${est.id}`} className="underline">
              Rythme et publication
            </Link>
            .
          </Alert>
        </div>
      )}
      <Card>
        <CardTitle hint="Un vrai titre (« Burger maison », « Terrasse au soleil ») permet aussi à ALTAIR d'en faire le sujet d'une actualité. Un nom de fichier (« IMG_1234 ») sert seulement d'image.">
          {nombre(lib.photos.length)} photo{lib.photos.length > 1 ? "s" : ""} · {nombre(lib.unused)} jamais publiée
          {lib.unused > 1 ? "s" : ""}
        </CardTitle>
        {manage ? (
          <GooglePhotoUpload establishmentId={est.id} />
        ) : (
          <p className="text-sm text-muted">
            Lecture seule : il faut le droit de modifier le marketing pour ajouter des photos.
          </p>
        )}
        <p className="mt-2 text-xs text-muted">
          Une seule photothèque : ces photos servent aussi pour Instagram et Facebook (les photos de produits
          d&apos;Achats n&apos;y sont pas). Retouche naturelle, jamais d&apos;effet filtre.
        </p>
      </Card>
      {lib.photos.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="Aucune photo pour l'instant">
            Ajoutez vos photos de plats, de salle ou d&apos;équipe : elles partiront avec vos actualités Google.
          </EmptyState>
        </div>
      ) : (
        <ul id="photos" className="mt-4 grid scroll-mt-20 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-google-photos>
          {items.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-xl border border-border bg-surface">
              <Img
                src={`${p.url}?vignette=1`}
                alt={p.title}
                className="aspect-[4/3] w-full object-cover"
                loading="lazy"
              />
              <div className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {p.posts ? (
                    <Badge tone="neutral">
                      Utilisée {p.posts} fois · dernière le {fmt.format(p.lastPostAt!)}
                    </Badge>
                  ) : (
                    <Badge tone="success">Jamais publiée</Badge>
                  )}
                  {p.rank && <Badge tone="info">Prochaine n° {p.rank}</Badge>}
                  {p.unusable ? (
                    <Badge tone="danger" title="Google demande au moins 250 × 250 pixels.">
                      Trop petite pour Google
                    </Badge>
                  ) : (
                    !p.subject && (
                      <Badge
                        tone="warning"
                        title="Sans vrai titre (nom de fichier) : l’actualité aura un texte général. Donnez-lui un titre (ex. « Spaghetti à la tomate ») pour un texte sur mesure."
                      >
                        Texte général
                      </Badge>
                    )
                  )}
                </div>
                {manage ? (
                  <>
                    <ActionForm
                      action={renameGooglePhotoAction}
                      submit="Renommer"
                      buttonClass={small}
                      className="flex items-end gap-2 space-y-0"
                      hidden={{ id: p.id, tags: p.tags.join(", ") }}
                    >
                      <Input
                        name="title"
                        defaultValue={p.title}
                        aria-label="Titre de la photo"
                        maxLength={120}
                        className="min-w-0 flex-1"
                      />
                    </ActionForm>
                    <ActionForm
                      action={archiveGooglePhotoAction}
                      submit="Ne plus utiliser"
                      buttonClass={small}
                      hidden={{ id: p.id }}
                      confirm="Retirer cette photo ? Elle ne sera plus utilisée (les actualités déjà préparées la gardent)."
                    />
                  </>
                ) : (
                  <p className="text-sm">{p.title}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager
        page={page}
        pages={pages}
        href={(n) => `/reputation/photos?e=${est.id}${n > 1 ? `&p=${n}` : ""}#photos`}
        label="Pages des photos"
        className="mt-4"
      />
    </>
  );
}
