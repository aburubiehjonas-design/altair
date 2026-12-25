import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getGooglePostSettings, googlePhotoLibrary } from "@/lib/services/marketing/google-posts";
import { nombre } from "@/lib/format/nombre";
import { nextThenNewest, photoPage } from "@/lib/social/photo-order";
import { ActionForm } from "@/components/ui/action-form";
import { Pager } from "@/components/ui/pager";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, PageHeader, Select } from "@/components/ui/primitives";
import { GoogleReadingAlert } from "@/components/google/reading-alert";
import { googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { loadScope } from "../../scope-data";
import { removedPhotos } from "@/lib/services/marketing/media";
import { awaitedPhotoWarning, photosAwaited } from "@/lib/services/marketing/photo-prevue";
import { listingPhotos } from "@/lib/services/marketing/google-listing-photos";
import { LISTING_CATEGORIES, LISTING_PHOTO_UNSURE, listingCategoryLabel } from "@/lib/google/listing-photos";
import {
  archiveGooglePhotoAction,
  removeFromListingAction,
  renameGooglePhotoAction,
  restoreGooglePhotoAction,
  sendToListingAction,
} from "./actions";
import { GooglePhotoUpload } from "./upload";
import { RestaurantLink } from "@/components/ui/restaurant-link";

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
  const [lib, st, listing, problems] = await Promise.all([
    googlePhotoLibrary(s.ctx, est.id),
    getGooglePostSettings(s.ctx, est.id),
    listingPhotos(s.ctx, est.id),
    googleReadingProblems(s.ctx, [est.id]),
  ]);
  const publish = listing.linked && hasPermission(s.ctx, "reviews.manage");
  const manage = hasPermission(s.ctx, "marketing.manage");
  const removed = manage ? await removedPhotos(s.ctx, est.id) : [];
  const { items, page, pages } = photoPage(nextThenNewest(lib.photos), sp.p);
  const awaited = manage
    ? await photosAwaited(
        s.ctx,
        items.map((p) => p.id),
      )
    : new Map<string, number>();
  const tab = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Mes photos"
        description="Une par actualité Google, jamais la même avant d'avoir utilisé les autres."
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {scope.establishments.map((e) => (
            <RestaurantLink
              key={e.id}
              href={`/reputation/photos?e=${e.id}`}
              aria-current={e.id === est.id ? "page" : undefined}
              className={tab(e.id === est.id)}
            >
              {e.name}
            </RestaurantLink>
          ))}
        </nav>
      )}
      <GoogleReadingAlert problems={problems} />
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
                    <Badge tone="success">Jamais en actualité</Badge>
                  )}
                  {listing.byMedia.get(p.id)?.state === "envoyee" && (
                    <Badge tone="success">
                      Sur la fiche · {listingCategoryLabel(listing.byMedia.get(p.id)!.category)}
                    </Badge>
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
                      confirm={
                        (listing.byMedia.get(p.id)?.state === "envoyee"
                          ? "Ne plus utiliser cette photo ? Elle reste sur votre fiche Google : vous pourrez l'en retirer en bas de cette page."
                          : "Retirer cette photo ? Elle ne sera plus proposée. Vous pourrez la remettre en bas de la page.") +
                        awaitedPhotoWarning(awaited.get(p.id) ?? 0)
                      }
                    />
                  </>
                ) : (
                  <p className="text-sm">{p.title}</p>
                )}
                {publish && !p.unusable && (
                  <ListingPhotoForm establishmentId={est.id} mediaId={p.id} sent={listing.byMedia.get(p.id)} />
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
      {listing.leftOnline.length > 0 && (
        <section className="mt-6" data-left-online>
          <h2 className="text-base font-semibold">Encore sur votre fiche Google</h2>
          <p className="mt-1 text-sm text-muted">
            Vous n&apos;utilisez plus ces photos dans ALTAIR, mais les clients les voient toujours sur Google.
          </p>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {listing.leftOnline.map((p) => (
              <li key={p.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3">
                <Img
                  src={`/media/${p.id}?vignette=1`}
                  alt={p.title}
                  className="size-20 shrink-0 rounded-lg object-cover"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-sm font-semibold break-words">{p.title}</p>
                  <p className="text-xs text-muted">{listingCategoryLabel(p.category)}</p>
                  {publish && (
                    <ListingPhotoForm
                      establishmentId={est.id}
                      mediaId={p.id}
                      sent={{ ...listing.byMedia.get(p.id)!, removable: p.removable }}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {removed.length > 0 && (
        <details className="mt-6 text-sm" data-photos-removed>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted hover:text-fg">
            Photos retirées ({removed.length === 30 ? "30 dernières" : removed.length})
          </summary>
          <ul className="mt-2 divide-y divide-border rounded-card border border-border bg-surface px-3">
            {removed.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <Img
                  src={`/media/${p.id}?vignette=1`}
                  alt=""
                  className="size-14 shrink-0 rounded-lg object-cover"
                  loading="lazy"
                />
                <span className="min-w-0 flex-1 truncate font-semibold">{p.title}</span>
                <ActionForm
                  action={restoreGooglePhotoAction}
                  hidden={{ id: p.id }}
                  submit="Remettre"
                  pending="…"
                  className="shrink-0"
                  buttonClass={small}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Fragment>
  );
}

/** Galerie de la fiche Google : ajouter la photo, ou retirer celle qu'ALTAIR y a mise. */
function ListingPhotoForm({
  establishmentId,
  mediaId,
  sent,
}: {
  establishmentId: string;
  mediaId: string;
  sent?: { state: string; error: string | null; removable: boolean; category: string };
}) {
  if (sent?.state === "envoi") return <p className="text-xs text-muted">Envoi sur la fiche en cours…</p>;
  if (sent?.state === "envoyee")
    return sent.removable ? (
      <ActionForm
        action={removeFromListingAction}
        submit="Retirer de ma fiche"
        buttonClass={small}
        hidden={{ id: mediaId, establishmentId }}
        confirm="Retirer cette photo de votre fiche Google ? Elle reste dans ALTAIR."
      />
    ) : (
      <p className="text-xs text-muted">Pour la retirer, passez directement par votre fiche Google.</p>
    );
  return (
    <div className="border-t border-border pt-2" data-listing-photo>
      {sent?.error && (
        <p className="mb-2 text-xs text-danger" data-listing-error>
          {sent.error === LISTING_PHOTO_UNSURE ? sent.error : `Dernier envoi non abouti : ${sent.error}`}
        </p>
      )}
      <ActionForm
        action={sendToListingAction}
        submit="Ajouter à ma fiche"
        pending="Envoi…"
        buttonClass={small}
        className="flex flex-wrap items-end gap-2 space-y-0"
        hidden={{ id: mediaId, establishmentId }}
        confirm="Ajouter cette photo à votre fiche Google ? Elle sera visible de tous."
      >
        <Select
          name="category"
          aria-label="Ce que montre la photo"
          defaultValue={sent?.category ?? "FOOD_AND_DRINK"}
          className="min-w-36 flex-1"
        >
          {LISTING_CATEGORIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </ActionForm>
    </div>
  );
}
