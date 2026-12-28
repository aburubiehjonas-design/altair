import { HintedTextarea } from "@/components/marketing/hinted-textarea";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance/money";
import { CAMPAIGN_SITE_STATES, campaignPostState, type CampaignSiteState } from "@/lib/marketing/campaign";
import { SOCIAL_NETWORKS } from "@/lib/social/rules";
import { listGroupCampaigns, sharedCampaignPhotos } from "@/lib/services/marketing/group-campaigns";
import { ActionForm } from "@/components/ui/action-form";
import { Img } from "@/components/ui/img";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { createGroupCampaignAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { requestNow } from "@/lib/request-now";

export const metadata: Metadata = { title: "Campagnes du groupe" };

const dt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const area =
  "min-h-24 w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs placeholder:text-muted";
type Tone = "neutral" | "success" | "warning" | "danger" | "info";
/** Ce qui reste à faire sur une publication : le lien l'ouvre directement. */
const NEXT: Partial<Record<CampaignSiteState, string>> = {
  a_valider: "à valider",
  partiel: "à compléter",
  echec: "en échec",
};

/**
 * Marketing › Aujourd'hui › Campagnes du groupe (v0.638, audit Marketing lot 5, MKX-18) : un texte écrit une fois,
 * une publication « à valider » par établissement, l'état de chacun et le budget prévu du groupe.
 */
export default async function GroupCampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const google = hasPermission(s.ctx, "reviews.manage");
  const [campaigns, photos] = await Promise.all([
    listGroupCampaigns(s.ctx),
    manage ? sharedCampaignPhotos(s.ctx) : Promise.resolve([]),
  ]);
  const now = requestNow();
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Groupe"
        title="Campagnes du groupe"
        description="Écrivez une fois : chaque établissement reçoit sa version à valider, peut l'adapter, et rien ne part sans sa validation."
      />
      {manage && scope.establishments.length > 1 && (
        <Card className="mb-4 max-w-3xl" data-campaign-form>
          <CardTitle hint="Marqueurs : {etablissement} (nom de l'établissement), {ville}. Le budget est un montant prévu, pour suivre le total du groupe : ALTAIR ne dépense rien.">
            Nouvelle campagne
          </CardTitle>
          <ActionForm action={createGroupCampaignAction} uneFois submit="Envoyer aux établissements pour validation">
            <div className="mt-3 space-y-4">
              <div>
                <Label htmlFor="c-title" required>
                  Nom de la campagne
                </Label>
                <Input id="c-title" name="title" maxLength={80} required placeholder="Menu de la Saint-Valentin" />
              </div>
              {google && (
                <div>
                  <Label htmlFor="c-google">Actualité Google (facultatif)</Label>
                  <HintedTextarea
                    google
                    id="c-google"
                    name="googleText"
                    className={area}
                    placeholder="Ce week-end chez {etablissement} à {ville} : …"
                  />
                </div>
              )}
              <div>
                <Label htmlFor="c-social">Instagram / Facebook (facultatif)</Label>
                <HintedTextarea id="c-social" name="socialCaption" className={area} />
                <fieldset className="mt-2 flex flex-wrap gap-4 text-sm">
                  <legend className="sr-only">Réseaux</legend>
                  {SOCIAL_NETWORKS.map((n) => (
                    <label key={n.code} className="inline-flex min-h-11 items-center gap-2">
                      <input type="checkbox" name="network" value={n.code} defaultChecked /> {n.label}
                    </label>
                  ))}
                </fieldset>
                {photos.length ? (
                  <fieldset className="mt-2">
                    <legend className="mb-1 text-meta font-medium">Photo (photothèque partagée du groupe)</legend>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {photos.map((p) => (
                        <label
                          key={p.id}
                          className="block cursor-pointer rounded-card border border-border p-1 has-checked:border-primary"
                        >
                          <input type="radio" name="mediaId" value={p.id} className="sr-only" />
                          <Img
                            src={`/media/${p.id}?vignette=1`}
                            alt={p.title}
                            className="aspect-square w-full rounded object-cover"
                          />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    Aucune photo partagée par le groupe : ajoutez-en une dans{" "}
                    <LienIci href="/mes-fichiers" className="underline">
                      Mes fichiers
                    </LienIci>{" "}
                    sans choisir d&apos;établissement.
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="c-at" required>
                  Date et heure de publication
                </Label>
                <Input id="c-at" name="scheduledAt" type="datetime-local" required className="w-60" />
              </div>
              <fieldset>
                <legend className="mb-1 text-meta font-medium">Établissements et budget prévu</legend>
                <ul className="space-y-2">
                  {scope.establishments.map((e) => (
                    <li key={e.id} className="flex items-center gap-3">
                      <label className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm">
                        <input type="checkbox" name="site" value={e.id} defaultChecked className="shrink-0" />
                        <span className="min-w-0 flex-1">
                          {e.name}
                          {e.city ? <span className="text-muted"> · {e.city}</span> : null}
                        </span>
                      </label>
                      <Input
                        name={`budget_${e.id}`}
                        inputMode="decimal"
                        placeholder="Budget prévu (€)"
                        aria-label={`Budget prévu pour ${e.name}`}
                        className="w-40 shrink-0"
                      />
                    </li>
                  ))}
                </ul>
              </fieldset>
            </div>
          </ActionForm>
        </Card>
      )}
      {campaigns.length === 0 ? (
        <EmptyState title="Aucune campagne">
          {scope.establishments.length > 1
            ? "Une campagne part dans les files « à valider » de chaque établissement."
            : "Les campagnes servent aux groupes de plusieurs établissements."}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {campaigns.map((c) => (
            <Card key={c.id} data-campaign={c.id}>
              <CardTitle
                hint={`Publication ${c.scheduledAt < now ? "était prévue" : "prévue"} le ${dt(c.scheduledAt)}`}
                action={
                  c.budget ? (
                    <span className="text-sm font-semibold" data-campaign-budget>
                      Budget prévu : {formatEUR(c.budget)}
                    </span>
                  ) : undefined
                }
              >
                {c.title}
              </CardTitle>
              <p className="mt-1 text-sm text-muted">
                {c.counts.aValider} à valider · {pluriel(c.counts.valide, "validée")} ·{" "}
                {pluriel(c.counts.publie, "publiée")}
                {c.counts.partiel ? ` · ${pluriel(c.counts.partiel, "publiée en partie", "publiées en partie")}` : ""}
                {c.counts.echec ? ` · ${c.counts.echec} en échec` : ""}
                {c.counts.expire ? ` · ${pluriel(c.counts.expire, "pas validée à temps", "pas validées à temps")}` : ""}
                {c.counts.retire ? ` · ${pluriel(c.counts.retire, "retirée depuis", "retirées depuis")}` : ""}
                {c.counts.annule
                  ? ` · ${pluriel(c.counts.annule, "refusée ou non créée", "refusées ou non créées")}`
                  : ""}
              </p>
              <ul className="mt-3 divide-y divide-border text-sm">
                {c.sites.map((site) => {
                  const st = CAMPAIGN_SITE_STATES[site.state];
                  return (
                    <li key={site.establishmentId} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="min-w-40 font-medium">{site.name}</span>
                      <Badge tone={st.tone as Tone}>
                        {/* Rien n'a pu être préparé ici : personne n'a refusé, la raison suit. */}
                        {site.note && !site.google && !site.social ? "Non créée" : st.label}
                      </Badge>
                      {site.budget && <span className="text-muted">{formatEUR(Money.of(site.budget))}</span>}
                      {site.note && <span className="text-danger">{site.note}</span>}
                      <span className="flex flex-wrap gap-x-3 sm:ml-auto">
                        {(
                          [
                            ["Actualité", "/reputation/actualites", site.google],
                            ["Publication", "/reseaux-sociaux", site.social],
                          ] as const
                        ).map(([what, path, post]) => {
                          const next = post && NEXT[campaignPostState(post.status) ?? "annule"];
                          return next ? (
                            <Link
                              key={path}
                              href={`${path}/${post.id}`}
                              className="inline-flex min-h-11 items-center underline"
                            >
                              {what} {next}
                            </Link>
                          ) : null;
                        })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
          {campaigns.length >= 20 && (
            <p className="text-xs text-muted">Les 20 campagnes les plus récentes sont affichées.</p>
          )}
        </div>
      )}
    </>
  );
}
