import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { platformBoard } from "@/lib/services/marketing/review-platforms";
import { frRating, platformOf } from "@/lib/reputation/platforms";
import { publicOrigin } from "@/lib/http/public-origin";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { confirmPageAction, pastedReviewAction, platformLinksAction, qrModeAction, ratingAction } from "./actions";

export const metadata: Metadata = { title: "Mes notes partout" };

const btn =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary =
  "inline-flex h-11 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-9";
const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const frInt = (n: number) => n.toLocaleString("fr-FR");

/**
 * « Mes notes partout » (v0.396) : toutes les notes du restaurant sur une page. Google se met à jour tout seul ; les autres
 * plateformes n'ont pas d'API ouverte aux restaurants : deux chiffres à recopier, et un bouton qui ouvre leur espace pro.
 */
export default async function PlatformsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "reviews.manage");
  const b = await platformBoard(s.ctx, est.id, todayParis(), publicOrigin(await headers()));
  const target = b.target ? platformOf(b.target.code) : null;
  const scans = b.scans30.reduce((t, x) => t + x.scans, 0);
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · Avis · ${est.name}`}
        title="Mes notes partout"
        description="Toutes vos notes au même endroit."
      />

      <div className="mb-6 grid gap-4 md:grid-cols-[1fr_1.4fr]">
        <Card data-combined>
          <p className="text-xs font-medium text-muted">Note globale</p>
          <p className="num mt-2 text-display font-bold leading-none tracking-[-0.03em]">
            {b.combined ? `${frRating(b.combined.rating)} / 5` : "Donnée manquante"}
          </p>
          <p className="mt-2 text-xs text-muted">
            {b.combined
              ? `${frInt(b.combined.count)} avis · ${b.combined.platforms} plateforme${b.combined.platforms > 1 ? "s" : ""}`
              : "Ajoutez une note ci-dessous."}
          </p>
          {b.toUpdate > 0 && (
            <p className="mt-2">
              <Badge tone="warning">
                {b.toUpdate} note{b.toUpdate > 1 ? "s" : ""} à mettre à jour
              </Badge>
            </p>
          )}
        </Card>
        <Card data-qr-target={b.target?.code ?? ""}>
          <p className="text-xs font-medium text-muted">QR code d&apos;avis</p>
          <p className="mt-2 text-lg font-semibold">{target ? `Envoie vers ${target.label}` : "Aucun lien d'avis"}</p>
          <p className="mt-1 text-xs text-muted">
            {b.mode === "google" ? "Toujours Google." : "La plateforme qui a le moins d'avis."}
            {scans > 0 && ` · ${scans} scan${scans > 1 ? "s" : ""} en 30 jours`}
          </p>
          {manage && (
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionForm
                action={qrModeAction}
                hidden={{ establishmentId: est.id, mode: "equilibre" }}
                submit="Le moins d'avis"
                buttonClass={b.mode === "equilibre" ? primary : btn}
                className="space-y-0"
              />
              <ActionForm
                action={qrModeAction}
                hidden={{ establishmentId: est.id, mode: "google" }}
                submit="Toujours Google"
                buttonClass={b.mode === "google" ? primary : btn}
                className="space-y-0"
              />
              <a href={`/reputation/lien?e=${est.id}`} className={btn}>
                Imprimer le QR
              </a>
            </div>
          )}
        </Card>
      </div>

      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {b.rows.map((r) => (
          <li key={r.code}>
            <Card className="h-full" data-platform={r.code}>
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 text-base font-semibold">{r.label}</p>
                {r.auto ? (
                  <Badge tone="success">Automatique</Badge>
                ) : r.rating && r.stale ? (
                  <Badge tone="warning">À mettre à jour</Badge>
                ) : null}
                {b.target?.code === r.code && <Badge tone="info">QR</Badge>}
              </div>
              <p className="mt-2 flex items-baseline gap-2">
                <span className="num text-h1 font-bold leading-none tracking-[-0.03em]" data-rating>
                  {r.rating ? frRating(r.rating) : "—"}
                </span>
                <span className="text-sm text-muted">{r.rating ? "/ 5" : "Donnée manquante"}</span>
                {r.delta && r.delta !== "=" && (
                  <span className={`text-xs font-semibold ${r.delta.startsWith("+") ? "text-success" : "text-danger"}`}>
                    {r.delta}
                  </span>
                )}
              </p>
              <p className="mt-1 text-xs text-muted">
                {r.count !== null ? `${frInt(r.count)} avis` : "Nombre d'avis inconnu"}
                {r.recordedOn && ` · ${r.auto ? "lu le" : "noté le"} ${frDate(r.recordedOn)}`}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <a href={r.manageUrl} target="_blank" rel="noopener noreferrer" className={btn}>
                  Répondre
                </a>
                {r.pageUrl && (
                  <a href={r.pageUrl} target="_blank" rel="noopener noreferrer" className={btn}>
                    Ma page
                  </a>
                )}
              </div>

              {manage && r.found && (
                <div className="mt-3 rounded-btn bg-surface-2 p-3" data-found={r.code}>
                  <p className="text-xs text-muted">
                    {r.foundFrom === "google" ? "Trouvée sur votre fiche Google" : "Votre page Facebook reliée"}
                  </p>
                  <a
                    href={r.found}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block truncate text-sm text-accent underline"
                  >
                    {r.found.replace(/^https:\/\/(www\.)?/, "")}
                  </a>
                  <ActionForm
                    action={confirmPageAction}
                    hidden={{ establishmentId: est.id, platform: r.code, pageUrl: r.found }}
                    submit="C'est ma page"
                    pending="…"
                    buttonClass={`${primary} mt-2`}
                    className="space-y-0"
                  />
                </div>
              )}
              {manage && !r.found && !r.pageUrl && r.searchUrl && (
                <div className="mt-3" data-find={r.code}>
                  <a href={r.searchUrl} target="_blank" rel="noopener noreferrer" className={btn}>
                    Trouver ma page
                  </a>
                  <ActionForm
                    action={confirmPageAction}
                    hidden={{ establishmentId: est.id, platform: r.code }}
                    submit="Enregistrer"
                    pending="…"
                    buttonClass={btn}
                    className="mt-2 flex flex-wrap items-center gap-2 space-y-0"
                  >
                    <Input
                      name="pageUrl"
                      type="url"
                      required
                      placeholder="Coller le lien de la page"
                      aria-label={`Lien de ma page ${r.label}`}
                      className="w-52"
                    />
                  </ActionForm>
                </div>
              )}

              {manage && !r.auto && (
                <ActionForm
                  action={ratingAction}
                  hidden={{ establishmentId: est.id, platform: r.code }}
                  submit="Mettre à jour"
                  pending="…"
                  buttonClass={btn}
                  className="mt-3 flex flex-wrap items-center gap-2 space-y-0"
                >
                  <Input
                    name="rating"
                    inputMode="decimal"
                    required
                    placeholder="Note"
                    aria-label={`Note ${r.label}`}
                    defaultValue={r.rating ? frRating(r.rating) : ""}
                    className="w-20"
                  />
                  <Input
                    name="count"
                    inputMode="numeric"
                    placeholder="Avis"
                    aria-label={`Nombre d'avis ${r.label}`}
                    defaultValue={r.count ?? ""}
                    className="w-24"
                  />
                </ActionForm>
              )}

              {manage && r.code !== "google" && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-xs font-semibold text-muted hover:text-fg">Liens</summary>
                  <ActionForm
                    action={platformLinksAction}
                    hidden={{ establishmentId: est.id, platform: r.code }}
                    submit="Enregistrer"
                    buttonClass={btn}
                    className="mt-2"
                  >
                    <Input
                      name="pageUrl"
                      type="url"
                      placeholder="Lien de ma page"
                      aria-label={`Lien de ma page ${r.label}`}
                      defaultValue={r.pageUrl ?? ""}
                    />
                    {r.qrAllowed ? (
                      <>
                        <Input
                          name="reviewUrl"
                          type="url"
                          placeholder={r.reviewHint ?? "Lien « laisser un avis »"}
                          aria-label={`Lien laisser un avis ${r.label}`}
                          defaultValue={r.reviewUrl ?? ""}
                        />
                        <label className="flex items-center gap-2 text-xs">
                          <input type="checkbox" name="inQr" defaultChecked={r.inQr} className="size-4" />
                          Dans le QR code
                        </label>
                      </>
                    ) : (
                      <p className="text-xs text-muted">Pas dans le QR : {r.qrWhy}</p>
                    )}
                  </ActionForm>
                </details>
              )}
              {r.code === "google" && !b.googleLinked && (
                <p className="mt-3 text-xs">
                  <Link href="/reputation/google" className="text-accent underline">
                    Relier Google
                  </Link>
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>

      {manage && (
        <Card className="mt-6" data-paste-review>
          <p className="text-base font-semibold">Un avis à répondre ailleurs que sur Google ?</p>
          <p className="mt-1 text-xs text-muted">Collez-le : la réponse est prête à copier.</p>
          <ActionForm
            action={pastedReviewAction}
            hidden={{ establishmentId: est.id }}
            submit="Préparer la réponse"
            pending="…"
            buttonClass={primary}
            className="mt-3"
          >
            <div className="flex flex-wrap gap-2">
              <Select name="source" aria-label="Plateforme" defaultValue="tripadvisor" className="w-40">
                {b.rows
                  .filter((r) => r.code !== "google")
                  .map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
              </Select>
              <Select name="rating" aria-label="Étoiles" defaultValue="5" className="w-24">
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} ★
                  </option>
                ))}
              </Select>
              <Input name="author" placeholder="Prénom du client" aria-label="Prénom du client" className="w-44" />
            </div>
            <textarea
              name="text"
              aria-label="Texte de l'avis"
              placeholder="Texte de l'avis"
              maxLength={5000}
              className="min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm"
            />
          </ActionForm>
        </Card>
      )}
    </>
  );
}
