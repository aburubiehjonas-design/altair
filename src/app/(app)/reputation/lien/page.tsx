import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { Fragment } from "react";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getSettings } from "@/lib/services/marketing/reputation-reglages";
import { getReviewCard } from "@/lib/services/marketing/review-card";
import { reviewQrChoice } from "@/lib/services/marketing/review-platforms";
import { headers } from "next/headers";
import { publicOrigin } from "@/lib/http/public-origin";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { loadScope } from "../../scope-data";
import { settingsAction } from "../actions";
import { cardLogoAction, qrModeAction } from "./actions";
import { CardEditor } from "./card-editor";

export const metadata: Metadata = { title: "Lien et QR code d'avis" };

/** « Google (1 204 avis) », « Tripadvisor (310 avis relevés le 03/11/2026) » : d'où vient le choix du QR code. */
const platformCount = (p: { label: string; count: number | null; recordedOn: string | null }) =>
  p.count === null
    ? `${p.label} (nombre d'avis inconnu)`
    : `${p.label} (${nombre(p.count)} avis${p.recordedOn ? `, relevé du ${p.recordedOn.split("-").reverse().join("/")}` : ""})`;

export default async function ReviewLinkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const cfg = await getSettings(s.ctx, est.id);
  const manage = hasPermission(s.ctx, "reviews.manage");
  const rc = await getReviewCard(s.ctx, est.id, undefined, publicOrigin(await headers()));
  const logoUrl = rc.logo ? `/reputation/lien/logo?establishmentId=${est.id}&v=${rc.logoVersion}` : null;
  // QR « équilibré » (v0.396) : le même lien que la carte d'avis imprimée.
  const qrUrl = rc.reviewUrl;
  const balanced = !!qrUrl && qrUrl !== cfg.reviewUrl && qrUrl.includes("/avis/");
  const choice = await reviewQrChoice(s.ctx, est.id);
  const qr = qrUrl ? await QRCode.toString(qrUrl, { type: "svg", margin: 1 }) : null;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Lien et QR code d'avis"
        description="Le lien « laisser un avis » de votre fiche Google, repris automatiquement : ALTAIR en fait un QR code à imprimer pour la salle, l'addition ou le comptoir."
      />
      <ChoixRestaurant page="/reputation/lien" establishments={scope.establishments} selected={est.id} />
      <div className="grid gap-6 lg:grid-cols-2">
        {manage && (
          <Card>
            <CardTitle>Réglages</CardTitle>
            <ActionForm
              action={settingsAction}
              hidden={{
                establishmentId: est.id,
                [CHAMPS_LUS]: champsLus({
                  reviewUrl: cfg.googleReviewUrl ? cfg.manualReviewUrl : cfg.reviewUrl,
                  signature: cfg.signature,
                }),
              }}
              submit="Enregistrer"
              buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
            >
              {cfg.googleReviewUrl ? (
                <div data-google-review-url>
                  <p className="text-sm font-medium">Lien pour laisser un avis</p>
                  <p className="mt-1 break-all text-sm">{cfg.googleReviewUrl}</p>
                  <p className="mt-1 text-xs text-muted">
                    Repris automatiquement de votre fiche Google reliée : rien à copier.
                  </p>
                  <input type="hidden" name="reviewUrl" value={cfg.manualReviewUrl ?? ""} />
                </div>
              ) : (
                <div>
                  <Label htmlFor="rs-url">Lien pour laisser un avis</Label>
                  <Input
                    id="rs-url"
                    name="reviewUrl"
                    type="url"
                    defaultValue={cfg.reviewUrl ?? ""}
                    placeholder="https://g.page/r/…/review"
                  />
                  <p className="mt-1 text-xs text-muted">
                    Reliez votre fiche dans Réglages › Connexions pour qu&apos;il soit repris tout seul ; sinon, dans
                    Google&nbsp;: votre fiche, «&nbsp;Demander des avis&nbsp;», puis copier le lien.
                  </p>
                </div>
              )}
              <div>
                <Label htmlFor="rs-sig">Signature des réponses</Label>
                <Input
                  id="rs-sig"
                  name="signature"
                  defaultValue={cfg.signature ?? ""}
                  placeholder={`L'équipe ${deLieu(est.name)}`}
                />
              </div>
            </ActionForm>
          </Card>
        )}
        <Card>
          <CardTitle>QR code</CardTitle>
          {qr ? (
            <div className="space-y-3">
              <div
                className="mx-auto w-56 max-w-full rounded-xl bg-white p-3"
                aria-label="QR code vers la page d'avis"
                role="img"
                dangerouslySetInnerHTML={{ __html: qr }}
              />
              <p className="break-all text-center text-xs text-muted">{qrUrl}</p>
              {balanced && (
                <p className="text-center text-xs text-muted" data-qr-balanced>
                  Envoie vers la plateforme qui a le moins d&apos;avis
                  {choice ? ` : ${choice.platforms.map(platformCount).join(", ")}` : ""}.
                </p>
              )}
              {balanced && choice && (
                <p className="text-center text-xs text-muted" data-qr-scans>
                  {choice.scans.length
                    ? `Scanné ${nombre(choice.scans.reduce((n, x) => n + x.scans, 0))} fois en 30 jours : ${choice.scans.map((x) => `${x.label} ${nombre(x.scans)}`).join(", ")}.`
                    : "Pas encore scanné ces 30 derniers jours."}
                </p>
              )}
              {manage && choice && (
                <div className="flex justify-center" data-qr-mode>
                  <ActionForm
                    action={qrModeAction}
                    hidden={{ establishmentId: est.id, mode: balanced ? "google" : "equilibre" }}
                    submit={balanced ? "Toujours envoyer vers Google" : "Envoyer là où il manque des avis"}
                    buttonClass="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-2 lg:h-10"
                  >
                    {null}
                  </ActionForm>
                </div>
              )}
              <p className="text-center text-sm">Votre avis compte ! Scannez pour nous laisser un mot.</p>
            </div>
          ) : (
            <p className="text-sm text-muted">
              {manage
                ? "Renseignez le lien pour obtenir le QR code."
                : "Pas encore de QR code : une personne qui gère les avis doit d'abord renseigner le lien."}
            </p>
          )}
        </Card>
      </div>
      <section className="mt-8 space-y-4" aria-labelledby="carte-avis">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="carte-avis" className="font-display text-2xl font-semibold">
              Carte d&apos;avis à imprimer
            </h2>
            <p className="text-sm text-muted">
              Carte de visite, chevalet de table ou autocollant avec votre logo, vos infos et le QR code. Modifiez-la
              par message, puis téléchargez le PDF.
            </p>
          </div>
          {manage && (
            <div className="flex flex-wrap items-center gap-2" data-card-logo>
              <ActionForm
                action={cardLogoAction}
                hidden={{ establishmentId: est.id }}
                submit={rc.logo === "carte" ? "Remplacer le logo" : "Ajouter le logo"}
                className="flex flex-wrap items-center gap-2"
                buttonClass="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-10"
              >
                <label htmlFor="card-logo" className="sr-only">
                  Logo (PNG, JPEG ou WebP, 2 Mo au plus)
                </label>
                <Input
                  id="card-logo"
                  name="logo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="max-w-72 py-1 text-sm file:mr-2 file:h-8 file:cursor-pointer file:rounded-btn file:border file:border-solid file:border-border file:bg-surface-2 file:px-2.5 file:text-xs file:font-semibold file:text-fg"
                />
              </ActionForm>
              {rc.logo === "carte" && (
                <ActionForm
                  action={cardLogoAction}
                  hidden={{ establishmentId: est.id, remove: "1" }}
                  submit="Retirer le logo"
                  buttonClass="inline-flex h-10 items-center rounded-btn px-3 text-sm text-muted hover:text-fg"
                >
                  {null}
                </ActionForm>
              )}
            </div>
          )}
        </div>
        <CardEditor
          establishmentId={est.id}
          initial={rc.card}
          defaults={rc.defaults}
          qrUrl={rc.reviewUrl}
          logoUrl={logoUrl}
          canManage={manage}
        />
      </section>
    </Fragment>
  );
}
