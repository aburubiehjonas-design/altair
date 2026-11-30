import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2, CircleAlert, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DESCRIPTION_MAX, DIRECTORIES, LINK_KEYS, PRICE_RANGES, hoursText } from "@/lib/seo/rules";
import { getSeo } from "@/lib/services/seo";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { markListingAction, saveSeoAction } from "./actions";

export const metadata: Metadata = { title: "Référencement" };
const btn = "inline-flex h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold lg:h-9";
const area = "w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm";
const stamp = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });

export default async function SeoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est) return (<><PageHeader eyebrow="ALTAIR Croissance" title="Référencement" /><EmptyState title="Aucun établissement accessible" /></>);
  const h = await headers();
  const origin = process.env.APP_URL?.replace(/\/$/, "") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const g = await getSeo(s.ctx, est.id, todayParis(), origin);
  const manage = hasPermission(s.ctx.role, "marketing.manage");
  const p = g.profile, i = g.input;
  const keywords = p?.keywords.length ? p.keywords : g.suggestions.keywords;
  const todo = g.checks.filter((c) => !c.ok);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Croissance" title="Référencement"
        description={`${est.name} · une seule fiche, reprise automatiquement de vos données (établissement, horaires de réservation, réservation en ligne, avis), à l'identique sur Google, les annuaires, votre site et pour les assistants IA. ALTAIR ne publie rien et n'invente aucun avis ni aucune position.`} />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">{scope.establishments.map((e) => (
          <Link key={e.id} href={`/referencement?e=${e.id}`} className={`rounded-full border px-3 py-1.5 text-sm ${e.id === est.id ? "border-accent bg-accent-soft font-medium" : "border-border"}`}>{e.name}</Link>
        ))}</nav>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <FigureCard figure={g.score} emphasis />
        <Card data-seo-checks>
          <CardTitle hint={`${g.checks.length - todo.length} critère(s) rempli(s) sur ${g.checks.length}`}>À faire pour être mieux trouvé</CardTitle>
          {todo.length === 0 ? <p className="text-sm text-success">Tout est en ordre. Vérifiez vos annuaires après chaque changement d&apos;horaires ou de téléphone.</p> : (
            <ul className="space-y-2">{todo.map((c) => (
              <li key={c.code} className="flex items-start gap-2 text-sm" data-check={c.code}>
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                <span><b>{c.label}</b> · {c.advice}{c.href && <> <Link href={c.href} className="text-accent hover:underline">Ouvrir</Link></>}</span>
              </li>
            ))}</ul>
          )}
          {g.checks.some((c) => c.ok) && <p className="mt-3 flex flex-wrap gap-1.5">{g.checks.filter((c) => c.ok).map((c) => <Badge key={c.code} tone="success"><CheckCircle2 className="mr-0.5 inline h-3 w-3" aria-hidden />{c.label}</Badge>)}</p>}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_420px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardTitle hint="Nom et adresse : Administration › Établissements">Fiche publique</CardTitle>
            <p className="mb-3 text-sm"><b>{i.name}</b> · {[i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "adresse à compléter"}</p>
            <div className="mb-4 rounded-xl bg-surface-2 p-3 text-xs">
              <p className="mb-1 font-medium">Horaires repris des services de réservation</p>
              {i.hours.length ? <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">{hoursText(i.hours).map((l) => <li key={l} className="first-letter:uppercase">{l}</li>)}</ul> : <p className="text-muted">Aucun service actif : créez vos services dans Réservations › Horaires.</p>}
              <p className="mt-1 text-muted">Réservation en ligne : {i.bookingUrl ? "active, lien ajouté automatiquement" : "non active"}</p>
            </div>
            {manage ? (
              <ActionForm action={saveSeoAction} hidden={{ establishmentId: est.id }} submit="Enregistrer la fiche" buttonClass={`${btn} w-full bg-accent text-white sm:w-auto`}>
                <div><Label htmlFor="s-desc">Description</Label>
                  <textarea id="s-desc" name="description" maxLength={DESCRIPTION_MAX} defaultValue={p?.description ?? g.suggestions.description ?? ""} className={`${area} min-h-32`} />
                  {g.suggestions.description && <p className="mt-1 text-xs text-warning">Description proposée par ALTAIR à partir de votre fiche : relisez-la et personnalisez-la avant d&apos;enregistrer.</p>}</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div><Label htmlFor="s-cui">Cuisines (séparées par des virgules)</Label><Input id="s-cui" name="cuisines" defaultValue={p?.cuisines.join(", ") ?? ""} placeholder="Ex. française, bistronomique" /></div>
                  <div><Label htmlFor="s-price">Gamme de prix</Label><Select id="s-price" name="priceRange" defaultValue={p?.priceRange ?? ""}><option value="">—</option>{PRICE_RANGES.map((r) => <option key={r} value={r}>{r}</option>)}</Select></div>
                  <div><Label htmlFor="s-phone">Téléphone public</Label><Input id="s-phone" name="phone" type="tel" defaultValue={p?.phone ?? ""} /></div>
                  <div><Label htmlFor="s-email">E-mail public</Label><Input id="s-email" name="email" type="email" defaultValue={p?.email ?? ""} /></div>
                  <div><Label htmlFor="s-web">Site internet</Label><Input id="s-web" name="website" type="url" defaultValue={p?.website ?? ""} placeholder="https://" /></div>
                  <div><Label htmlFor="s-menu">Lien de la carte</Label><Input id="s-menu" name="menuUrl" type="url" defaultValue={p?.menuUrl ?? ""} placeholder="https://" /></div>
                  {LINK_KEYS.map((l) => <div key={l.code}><Label htmlFor={`s-l-${l.code}`}>{l.label}</Label><Input id={`s-l-${l.code}`} name={`link_${l.code}`} type="url" defaultValue={p?.links[l.code] ?? ""} placeholder="https://" /></div>)}
                </div>
                <div><Label htmlFor="s-kw">Mots-clés visés</Label><textarea id="s-kw" name="keywords" defaultValue={keywords.join(", ")} className={`${area} min-h-16`} />
                  <p className="mt-1 text-xs text-muted">{p?.keywords.length ? `Suggestions : ${g.suggestions.keywords.slice(0, 6).join(", ") || "aucune nouvelle"}.` : "Proposés à partir de la ville et des cuisines : gardez ceux qui vous ressemblent."} Utilisez-les dans la description et vos publications, sans les répéter à l&apos;excès.</p></div>
              </ActionForm>
            ) : <p className="whitespace-pre-line text-sm">{p?.description ?? "Description non renseignée."}</p>}
          </Card>

          <Card>
            <CardTitle hint="À coller dans l'en-tête de votre site (ou à donner à votre prestataire web)">Balisage pour Google et les assistants IA</CardTitle>
            <textarea readOnly aria-label="Balisage JSON-LD" data-jsonld className={`${area} min-h-48 font-mono text-xs`} value={`<script type="application/ld+json">\n${JSON.stringify(g.jsonLd, null, 2)}\n</script>`} />
            <p className="mt-1 text-xs text-muted">Format schema.org « Restaurant », lu par Google, Bing et les assistants IA. Il figure aussi sur votre page de réservation en ligne, que Google n'indexe pas : collez-le sur votre site pour qu'il compte. Aucune note d&apos;avis n&apos;y figure : Google interdit de s&apos;attribuer ses propres avis.</p>
          </Card>

          <Card>
            <CardTitle hint="Même texte partout : Google, Apple Plans, Bing, TheFork, Tripadvisor, votre site">Fiche à copier</CardTitle>
            <textarea readOnly aria-label="Fiche texte" data-plain-profile className={`${area} min-h-48 text-xs`} value={g.plain} />
          </Card>
        </div>

        <Card className="min-w-0" data-directories>
          <CardTitle hint="Cochez après vérification ; ALTAIR signale tout seul une fiche à corriger si une information change">Annuaires</CardTitle>
          <ul className="space-y-3">{DIRECTORIES.map((d) => {
            const l = g.listings.find((x) => x.directory === d.code);
            const state = !l ? { t: "À vérifier", tone: "neutral" as const } : l.status === "absent" ? { t: "Absent", tone: "warning" as const } : l.stale ? { t: "À corriger", tone: "danger" as const } : { t: "En ligne", tone: "success" as const };
            return (
              <li key={d.code} className="rounded-xl border border-border p-3" data-directory={d.code}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a href={l?.url ?? d.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-sm font-medium hover:text-accent">{d.label}<ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>
                  <Badge tone={state.tone}>{state.t}</Badge>
                </div>
                {l && <p className="mt-1 text-xs text-muted">Vérifié le {stamp(l.checkedAt)}{l.stale ? " · nom, adresse, téléphone ou site ont changé depuis" : ""}</p>}
                {manage && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <ActionForm action={markListingAction} hidden={{ establishmentId: est.id, directory: d.code, status: "en_ligne", url: l?.url ?? "" }} submit={l?.stale ? "Corrigé" : "En ligne et à jour"} buttonClass={`${btn} border border-border`} />
                    {l?.status !== "absent" && <ActionForm action={markListingAction} hidden={{ establishmentId: est.id, directory: d.code, status: "absent" }} submit="Absent" buttonClass={`${btn} border border-border text-muted`} />}
                  </div>
                )}
              </li>
            );
          })}</ul>
          <p className="mt-3 text-xs text-muted">Lecture automatique de la fiche Google et des positions : en attente de l&apos;accès Google Business Profile et Search Console (à demander par le porteur, voir <Link href="/connect" className="text-accent hover:underline">Intégrations</Link>).</p>
        </Card>
      </div>
    </>
  );
}
