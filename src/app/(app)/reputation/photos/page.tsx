import { miseDeCote } from "@/lib/google-posts/photo-interne";
import { trouveMots } from "@/lib/format/sans-accent";
import { PhotoSearch, photoQuery } from "@/components/social/photo-search";
import { fr } from "@/lib/site/typo";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { googlePhotoLibrary } from "@/lib/services/marketing/google-posts-visuels";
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
import {
  LISTING_CATEGORIES,
  LISTING_PHOTO_GONE,
  LISTING_PHOTO_UNSURE,
  listingCategoryLabel,
} from "@/lib/google/listing-photos";
import {
  archiveGooglePhotoAction,
  removeFromListingAction,
  renameGooglePhotoAction,
  restoreGooglePhotoAction,
  sendToListingAction,
} from "./actions";
import { GooglePhotoUpload } from "./upload";
import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { OpenedSince } from "@/components/ui/opened-since";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { dateFr, premierDuMois } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Mes photos pour Google" };
export const dynamic = "force-dynamic";
const small =
  "inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold hover:bg-surface-2";
const volet = "inline-flex min-h-11 cursor-pointer items-center font-semibold text-accent hover:underline lg:min-h-0";
const fmt = dateFr({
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
  const q = photoQuery(sp.q);
  const found = q ? lib.photos.filter((p) => trouveMots(p.title, q)) : lib.photos;
  const { items, page, pages } = photoPage(nextThenNewest(found), sp.p);
  const awaited = manage
    ? await photosAwaited(
        s.ctx,
        items.map((p) => p.id),
      )
    : new Map<string, number>();
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Mes photos"
        description="Une par actualité Google, jamais la même avant d'avoir utilisé les autres."
      />
      <ChoixRestaurant page="/reputation/photos" establishments={scope.establishments} selected={est.id} />
      <GoogleReadingAlert problems={problems} />
      {!st.srcPhotos && (
        <div className="mb-4">
          <Alert tone="warning" title="Photos désactivées dans le rythme des actualités.">
            <Link href={`/reputation/actualites/reglages?e=${est.id}`} className="underline">
              Cocher «&nbsp;Mes photos&nbsp;»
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
        <CardTitle
          hint={fr(
            "Un vrai titre (« Burger maison », « Terrasse au soleil ») permet aussi à ALTAIR d'en faire le sujet d'une actualité. Un nom de fichier (« IMG_1234 ») sert seulement d'image.",
          )}
        >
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
      <PhotoSearch
        page="/reputation/photos"
        establishmentId={est.id}
        q={q}
        total={lib.photos.length}
        found={found.length}
      />
      {lib.photos.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="Aucune photo pour l'instant">
            {manage
              ? "Ajoutez vos photos de plats, de salle ou d'équipe : elles partiront avec vos actualités Google."
              : "Les photos ajoutées par l'équipe s'affichent ici."}
          </EmptyState>
        </div>
      ) : (
        <ul
          id="photos"
          className="mt-4 grid scroll-mt-20 grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4"
          data-google-photos
        >
          {items.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-xl border border-border bg-surface">
              <PhotoOuMot
                src={`${p.url}?vignette=1`}
                alt={p.title}
                className="aspect-[4/3] w-full object-cover"
                loading="lazy"
              />
              <div className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {p.prevue && <Badge tone="info">Prévue le {premierDuMois(fmt.format(p.prevue))}</Badge>}
                  {p.lastPostAt && (
                    <Badge tone="neutral" className="whitespace-normal!">
                      Utilisée {p.published} fois · dernière le {premierDuMois(fmt.format(p.lastPostAt))}
                    </Badge>
                  )}
                  {!p.posts && !p.unusable && <Badge tone="success">Jamais utilisée</Badge>}
                  {listing.byMedia.get(p.id)?.state === "envoyee" && (
                    <Badge tone="success" className="whitespace-normal!">
                      Sur la fiche · {listingCategoryLabel(listing.byMedia.get(p.id)!.category)}
                    </Badge>
                  )}
                  {p.rank && <Badge tone="info">Prochaine n° {p.rank}</Badge>}
                  {p.otherPlace && (
                    <Badge
                      tone="warning"
                      className="whitespace-normal!"
                      title="ALTAIR ne la publie pas tout seul ici. Vous pouvez la choisir vous-même pour une actualité."
                    >
                      {miseDeCote(p)}
                    </Badge>
                  )}
                  {p.unusable ? (
                    <Badge tone="danger" className="whitespace-normal!">
                      Trop petite ou incomplète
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
                <p className="line-clamp-2 text-sm font-semibold wrap-anywhere" title={p.title}>
                  {p.title}
                </p>
                {p.unusable && (
                  <p className="text-xs text-muted">
                    Google demande une photo entière, d&apos;au moins 250 × 250 pixels : ajoutez le fichier
                    d&apos;origine.
                  </p>
                )}
                {hasPermission(s.ctx, "reviews.manage") && !p.unusable && (
                  <Link
                    href={`/reputation/actualites/nouvelle?e=${est.id}&photo=${p.id}`}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2 lg:min-h-0"
                    data-photo-gpost={p.id}
                  >
                    Écrire une actualité avec cette photo
                  </Link>
                )}
                {publish && !p.unusable && <SurLaFiche est={est.id} photo={p.id} sent={listing.byMedia.get(p.id)} />}
                {manage && (
                  <ModifierPhoto
                    p={p}
                    online={listing.byMedia.get(p.id)?.state === "envoyee"}
                    awaited={awaited.get(p.id) ?? 0}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager
        page={page}
        pages={pages}
        href={(n) =>
          `/reputation/photos?e=${est.id}${q ? `&q=${encodeURIComponent(q)}` : ""}${n > 1 ? `&p=${n}` : ""}#photos`
        }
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
                <PhotoOuMot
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
                <PhotoOuMot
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

/**
 * Titre et retrait, d'un toucher sous chaque photo : ouverts partout, ils faisaient une page de 12 700 points au
 * téléphone pour 27 photos (C04-456). Le formulaire de la fiche Google suit la même règle.
 */
function ModifierPhoto({ p, online, awaited }: { p: { id: string; title: string }; online: boolean; awaited: number }) {
  return (
    <details className="text-sm" data-photo-edit>
      <summary className={volet}>Modifier</summary>
      <DansLeVolet>
        <div className="mt-1 space-y-3">
          <ActionForm
            action={renameGooglePhotoAction}
            submit="Renommer"
            buttonClass={small}
            className="space-y-2"
            hidden={{ id: p.id }}
          >
            <OpenedSince />
            <Input name="title" defaultValue={p.title} aria-label="Titre de la photo" maxLength={120} />
          </ActionForm>
          <ActionForm
            action={archiveGooglePhotoAction}
            submit="Ne plus utiliser"
            buttonClass={small}
            hidden={{ id: p.id }}
            confirm={
              (online
                ? "Ne plus utiliser cette photo ? Elle reste sur votre fiche Google : vous pourrez l'en retirer en bas de cette page."
                : "Retirer cette photo ? Elle ne sera plus proposée. Vous pourrez la remettre en bas de la page.") +
              awaitedPhotoWarning(awaited)
            }
          />
        </div>
      </DansLeVolet>
    </details>
  );
}

/** Fiche Google sous une photo : replié tant que rien n'est à dire ; un envoi refusé ou en cours reste visible. */
function SurLaFiche({ est, photo, sent }: { est: string; photo: string; sent?: ListingState }) {
  const form = <ListingPhotoForm establishmentId={est} mediaId={photo} sent={sent} />;
  if (sent?.error || sent?.state === "envoi") return form;
  return (
    <details className="text-sm" data-photo-listing>
      <summary className={volet}>{sent?.state === "envoyee" ? "Retirer de ma fiche" : "Ajouter à ma fiche"}</summary>
      <DansLeVolet>{form}</DansLeVolet>
    </details>
  );
}

type ListingState = { state: string; error: string | null; removable: boolean; category: string };
/** Galerie de la fiche Google : ajouter la photo, ou retirer celle qu'ALTAIR y a mise. */
function ListingPhotoForm({
  establishmentId,
  mediaId,
  sent,
}: {
  establishmentId: string;
  mediaId: string;
  sent?: ListingState;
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
          {sent.error === LISTING_PHOTO_UNSURE || sent.error === LISTING_PHOTO_GONE
            ? sent.error
            : `Dernier envoi non abouti : ${sent.error}`}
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
