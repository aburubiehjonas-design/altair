import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2, CircleAlert, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DESCRIPTION_MAX, LINK_KEYS, PRICE_RANGES, hoursText, type SeoInput } from "@/lib/seo/rules";
import { COSTS, DIRECTORY_CATEGORIES, STATE_LABELS, isCategory, paginate, type CopyField } from "@/lib/seo/directories";
import { CopyButton } from "@/components/ui/copy-button";
import { getSeo } from "@/lib/services/marketing/seo";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { markListingAction, saveSeoAction, setPublicPageAction } from "./actions";
import { publicRestaurantPage, publicRestaurantUrl } from "@/lib/services/marketing/visibility";
import { GoogleSections } from "./google-sections";
import { getMetaStatus } from "@/lib/services/marketing/social";
import { publicOrigin } from "@/lib/http/public-origin";
import { getGoogleAttributes, getGoogleFicheEdit } from "@/lib/services/marketing/google-fiche-edit";
import { formatPhone } from "@/lib/contact";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { RestaurantLink } from "@/components/ui/restaurant-link";

export const metadata: Metadata = { title: "Référencement" };
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";
const area = "w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const FIELD_LABELS: Record<CopyField, string> = {
  name: "Nom",
  address: "Adresse",
  phone: "Téléphone",
  website: "Site internet",
  email: "E-mail",
  description: "Description",
  cuisines: "Cuisine",
  price: "Gamme de prix",
  hours: "Horaires",
  booking: "Lien de réservation",
  menu: "Lien de la carte",
};
function fieldValue(f: CopyField, i: SeoInput): string | null {
  switch (f) {
    case "name":
      return i.name;
    case "address":
      return [i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
    case "phone":
      return i.phone;
    case "website":
      return i.website;
    case "email":
      return i.email;
    case "description":
      return i.description;
    case "cuisines":
      return i.cuisines.length ? i.cuisines.join(", ") : null;
    case "price":
      return i.priceRange;
    case "hours":
      return i.hours.length ? hoursText(i.hours).join("\n") : null;
    case "booking":
      return i.bookingUrl;
    case "menu":
      return i.menuUrl;
  }
}
const STATUS_FILTERS = [
  { code: "", label: "Tous" },
  { code: "a_faire", label: "À faire" },
  { code: "a_mettre_a_jour", label: "À mettre à jour" },
  { code: "inscrit", label: "Inscrits" },
] as const;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });

export default async function SeoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est)
    return (
      <>
        <PageHeader eyebrow="Marketing · Google" title="Référencement" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const h = await headers();
  const origin = publicOrigin(h);
  const g = await getSeo(s.ctx, est.id, todayParis(), origin);
  const manage = hasPermission(s.ctx, "marketing.manage");
  // Audit total v0.700 AX-08 (v0.702) : la fiche établissement (Administration) est refusée au gérant et à la lecture.
  const canStructure = hasPermission(s.ctx, "structure.manage");
  const p = g.profile,
    i = g.input;
  // Fiche Google reliée (v0.304) : valeurs lues chez Google en direct, l'enregistrement les modifie chez Google.
  const gg = await getGoogleFicheEdit(s.ctx, est.id);
  const gf = gg.linked ? gg.fiche : null;
  const ga = gf && hasPermission(s.ctx, "marketing.manage") ? await getGoogleAttributes(s.ctx, est.id) : null;
  // Horaires saisis une fois (v0.635, MKX-12) : la page Facebook reliée reçoit les mêmes horaires que Google.
  const meta = gf ? await getMetaStatus(s.ctx, est.id) : null;
  const fbLinked = meta?.state === "connected" && !!meta.pageId;
  // Société de test ou de démonstration : la page est notée en ligne mais personne ne la voit.
  const pageSeen = p?.publicEnabled && p.publicSlug ? !!(await publicRestaurantPage(p.publicSlug)) : false;
  const keywords = p?.keywords.length ? p.keywords : g.suggestions.keywords;
  const todo = g.checks.filter((c) => !c.ok);
  const cat = isCategory(one(sp.cat)) ? one(sp.cat) : "";
  const statut = STATUS_FILTERS.some((f) => f.code === one(sp.statut)) ? one(sp.statut) : "";
  const filtered = g.directories.filter(
    (x) =>
      (!cat || x.def.category === cat) &&
      (!statut || (statut === "inscrit" ? x.state === "inscrit" || x.state === "a_jour_detecte" : x.state === statut)),
  );
  const pg = paginate(filtered, Number(one(sp.p) || 1));
  const href = (o: { cat?: string; statut?: string; p?: number }) => {
    const q = new URLSearchParams({ e: est.id });
    const c = o.cat ?? cat,
      st = o.statut ?? statut;
    if (c) q.set("cat", c);
    if (st) q.set("statut", st);
    if (o.p && o.p > 1) q.set("p", String(o.p));
    return `/referencement?${q.toString()}#sites`;
  };
  const count = (k: string) =>
    g.directories.filter((x) =>
      k === "inscrit" ? x.state === "inscrit" || x.state === "a_jour_detecte" : x.state === k,
    ).length;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow="Marketing · Google"
        title="Référencement"
        meta={`${est.name} · une seule fiche, reprise automatiquement de vos données (établissement, horaires de réservation, réservation en ligne, avis), à l'identique sur Google, les annuaires, votre site et pour les assistants IA. ALTAIR ne publie rien et n'invente aucun avis ni aucune position.`}
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
          {scope.establishments.map((e) => (
            <RestaurantLink
              key={e.id}
              href={`/referencement?e=${e.id}`}
              aria-current={e.id === est.id ? "true" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-0 ${e.id === est.id ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
            >
              {e.name}
            </RestaurantLink>
          ))}
        </nav>
      )}

      <div className="mb-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          <div>
            <h2 className="sr-only">Chiffres clés</h2>
            <FigureCard figure={g.score} emphasis />
          </div>
          <p className="px-1 text-sm text-muted">
            Compte pour 40 points de votre{" "}
            <Link href={`/referencement/mots-cles?e=${est.id}`} className="text-accent underline underline-offset-2">
              score SEO local
            </Link>
            .
          </p>
        </div>
        <Card data-seo-checks>
          <CardTitle hint={`${pluriel(g.checks.length - todo.length, "critère rempli")} sur ${g.checks.length}`}>
            À faire pour être mieux trouvé
          </CardTitle>
          {todo.length === 0 ? (
            <p className="text-sm text-success">
              Tout est en ordre. Vérifiez vos annuaires après chaque changement d&apos;horaires ou de téléphone.
            </p>
          ) : (
            <ul className="space-y-2">
              {todo.map((c) => (
                <li key={c.code} className="flex items-start gap-2 text-sm" data-check={c.code}>
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                  <span>
                    <b>{c.label}</b> · {c.advice}
                    {c.href &&
                      lienOuvrable(s.ctx, c.href) &&
                      (canStructure || !c.href.startsWith("/administration")) && (
                        <>
                          {" "}
                          <Link
                            href={lienEtablissement(c.href, est.id)}
                            className="text-accent underline underline-offset-2"
                          >
                            Ouvrir
                          </Link>
                        </>
                      )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {g.checks.some((c) => c.ok) && (
            <p className="mt-3 flex flex-wrap gap-1.5">
              {g.checks
                .filter((c) => c.ok)
                .map((c) => (
                  <Badge key={c.code} tone="success">
                    <CheckCircle2 className="mr-0.5 inline h-3 w-3" aria-hidden />
                    {c.label}
                  </Badge>
                ))}
            </p>
          )}
        </Card>
      </div>

      <PhoneFold label="Fiche publique : description, liens, mots-clés">
        <div className="grid grid-cols-1 gap-6">
          <div className="min-w-0 space-y-6">
            <Card id="fiche">
              <CardTitle
                hint={
                  gf
                    ? "Reprise de votre fiche Google : ce que vous enregistrez ici change aussi sur Google"
                    : "Nom et adresse : Réglages › Mes restaurants"
                }
              >
                Fiche publique
              </CardTitle>
              {gg.linked && gg.error && (
                <div className="mb-3">
                  <Alert tone="warning" title={`Fiche Google illisible pour le moment : ${gg.error}`} />
                </div>
              )}
              {gf ? (
                <div className="mb-3 text-sm" data-google-fiche>
                  <p>
                    <b>{gf.title ?? i.name}</b> · {gf.address ?? "adresse non renseignée sur Google"}
                  </p>
                  {gf.categories.length > 0 && (
                    <p className="mt-1 text-xs text-muted">Catégories Google : {gf.categories.join(", ")}</p>
                  )}
                  {gf.pendingEdits && (
                    <p className="mt-1 text-xs text-warning">
                      Google contrôle encore une modification : elle apparaîtra sur la fiche après son contrôle.
                    </p>
                  )}
                </div>
              ) : (
                <p className="mb-3 text-sm">
                  <b>{i.name}</b> ·{" "}
                  {[i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") ||
                    "adresse à compléter"}
                </p>
              )}
              {!gf && (
                <div className="mb-4 rounded-xl border border-border bg-surface-2/60 p-3 text-xs">
                  <p className="mb-1 font-medium">
                    {g.hoursFromGoogle
                      ? "Horaires repris de votre fiche Google"
                      : "Horaires repris des services de réservation"}
                  </p>
                  {i.hours.length ? (
                    <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                      {hoursText(i.hours).map((l) => (
                        <li key={l} className="first-letter:uppercase">
                          {l}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted">
                      Aucun service actif : créez vos services dans Marketing › Réservations.
                    </p>
                  )}
                  <p className="mt-1 text-muted">
                    Réservation en ligne : {i.bookingUrl ? "active, lien ajouté automatiquement" : "non active"}
                  </p>
                </div>
              )}
              {manage && gf && (
                <GoogleSections
                  fiche={gf}
                  establishmentId={est.id}
                  attributes={ga}
                  facebook={fbLinked ? { pageName: meta?.pageName ?? null } : null}
                />
              )}
              {manage ? (
                <ActionForm
                  action={saveSeoAction}
                  hidden={{
                    establishmentId: est.id,
                    ...(gf ? { googleOwned: "1" } : {}),
                    // Textes proposés par ALTAIR (rien d'enregistré) : absents d'ici, ils s'enregistrent même sans retouche.
                    [CHAMPS_LUS]: champsLus({
                      cuisines: p?.cuisines.join(", "),
                      priceRange: p?.priceRange,
                      email: p?.email,
                      menuUrl: p?.menuUrl,
                      ...Object.fromEntries(LINK_KEYS.map((l) => [`link_${l.code}`, p?.links[l.code]])),
                      ...(p?.keywords.length ? { keywords: keywords.join(", ") } : {}),
                      ...(gf ? {} : { phone: formatPhone(p?.phone), website: p?.website }),
                      ...(!gf && p?.description ? { description: p.description } : {}),
                    }),
                  }}
                  submit={gf ? "Enregistrer dans ALTAIR (sans toucher Google)" : "Enregistrer la fiche"}
                  buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong sm:w-auto`}
                >
                  {!gf && (
                    <div>
                      <Label htmlFor="s-desc">Description</Label>
                      <textarea
                        id="s-desc"
                        name="description"
                        maxLength={DESCRIPTION_MAX}
                        defaultValue={p?.description ?? g.suggestions.description ?? ""}
                        className={`${area} min-h-32`}
                      />
                      {g.suggestions.description && (
                        <p className="mt-1 text-xs text-warning">
                          Description proposée par ALTAIR à partir de votre fiche : relisez-la et personnalisez-la avant
                          d&apos;enregistrer.
                        </p>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="s-cui">Cuisines (séparées par des virgules)</Label>
                      <Input
                        id="s-cui"
                        name="cuisines"
                        defaultValue={p?.cuisines.join(", ") ?? ""}
                        placeholder="Ex. française, bistronomique"
                      />
                    </div>
                    <div>
                      <Label htmlFor="s-price">Gamme de prix</Label>
                      <Select id="s-price" name="priceRange" defaultValue={p?.priceRange ?? ""}>
                        <option value="">—</option>
                        {PRICE_RANGES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {!gf && (
                      <div>
                        <Label htmlFor="s-phone">Téléphone public</Label>
                        <Input
                          id="s-phone"
                          name="phone"
                          type="tel"
                          autoComplete="off"
                          defaultValue={formatPhone(p?.phone)}
                        />
                      </div>
                    )}
                    <div>
                      <Label htmlFor="s-email">E-mail public</Label>
                      <Input id="s-email" name="email" type="email" autoComplete="off" defaultValue={p?.email ?? ""} />
                    </div>
                    {!gf && (
                      <div>
                        <Label htmlFor="s-web">Site internet</Label>
                        <Input
                          id="s-web"
                          name="website"
                          type="url"
                          defaultValue={p?.website ?? ""}
                          placeholder="https://"
                        />
                      </div>
                    )}
                    <div>
                      <Label htmlFor="s-menu">Lien de la carte</Label>
                      <Input
                        id="s-menu"
                        name="menuUrl"
                        type="url"
                        defaultValue={p?.menuUrl ?? ""}
                        placeholder="https://"
                      />
                    </div>
                    {LINK_KEYS.map((l) => (
                      <div key={l.code}>
                        <Label htmlFor={`s-l-${l.code}`}>{l.label}</Label>
                        <Input
                          id={`s-l-${l.code}`}
                          name={`link_${l.code}`}
                          type="url"
                          defaultValue={p?.links[l.code] ?? ""}
                          placeholder="https://"
                        />
                      </div>
                    ))}
                  </div>
                  <div>
                    <Label htmlFor="s-kw">Mots-clés visés</Label>
                    <textarea
                      id="s-kw"
                      name="keywords"
                      defaultValue={keywords.join(", ")}
                      className={`${area} min-h-16`}
                    />
                    <p className="mt-1 text-xs text-muted">
                      {p?.keywords.length
                        ? `Suggestions : ${g.suggestions.keywords.slice(0, 6).join(", ") || "aucune nouvelle"}.`
                        : "Proposés à partir de la ville et des cuisines : gardez ceux qui vous ressemblent."}{" "}
                      Utilisez-les dans la description et vos publications, sans les répéter à l&apos;excès.
                    </p>
                  </div>
                </ActionForm>
              ) : (
                <p className="whitespace-pre-line text-sm">{i.description ?? "Description non renseignée."}</p>
              )}
            </Card>
          </div>
        </div>
      </PhoneFold>

      <div className="mt-6">
        <PhoneFold label={`Où inscrire le restaurant (${g.directories.length} sites)`}>
          <Card className="min-w-0" data-directories id="sites">
            <CardTitle
              hint={`${g.directories.length} sites · ${pluriel(count("inscrit"), "inscrit")} · ${count("a_faire")} à faire · ${count("a_mettre_a_jour")} à mettre à jour`}
            >
              Où inscrire le restaurant
            </CardTitle>
            <p className="mb-3 text-xs text-muted">
              État suivi automatiquement : un site est « détecté » dès qu&apos;un autre module le prouve (lien
              enregistré, bouton Réserver, avis reçus, compte relié) et passe « à mettre à jour » dès que le nom,
              l&apos;adresse, le téléphone ou le site changent. Les informations à coller sont reprises de votre fiche :
              rien à ressaisir. Contenu vérifié le 01/12/2026.
            </p>
            <nav aria-label="Catégorie" className="mb-2 flex flex-wrap gap-2">
              {[{ code: "", label: "Toutes" }, ...DIRECTORY_CATEGORIES].map((c) => (
                <Link
                  key={c.code || "all"}
                  href={href({ cat: c.code, p: 1 })}
                  aria-current={cat === c.code ? "true" : undefined}
                  className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-0 ${cat === c.code ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
                >
                  {c.label}
                </Link>
              ))}
            </nav>
            <nav aria-label="État" className="mb-4 flex flex-wrap gap-2">
              {STATUS_FILTERS.map((f) => (
                <Link
                  key={f.code || "all"}
                  href={href({ statut: f.code, p: 1 })}
                  aria-current={statut === f.code ? "true" : undefined}
                  className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1 text-xs lg:min-h-0 ${statut === f.code ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong text-muted"}`}
                >
                  {f.label}
                </Link>
              ))}
            </nav>
            {pg.items.length === 0 ? (
              <p className="text-sm text-muted">Aucun site dans ce filtre.</p>
            ) : (
              <ul className="space-y-3">
                {pg.items.map(({ def: d, row: l, detection, state, url }) => {
                  const st = STATE_LABELS[state],
                    cost = COSTS[d.cost];
                  return (
                    <li
                      key={d.code}
                      className="rounded-xl border border-border bg-surface-2/60 p-4"
                      data-directory={d.code}
                      data-state={state}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <a
                          href={url ?? d.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-h-11 items-center gap-1 text-sm font-medium hover:text-accent lg:min-h-0"
                        >
                          {d.label}
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </a>
                        <span className="flex flex-wrap gap-1.5">
                          <Badge tone={cost.tone} title={d.costNote} className="whitespace-normal!">
                            {cost.label}
                          </Badge>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted">{d.why}</p>
                      {l && l.status !== "absent" && (
                        <p className="mt-1 text-xs text-muted">
                          Vérifié le {stamp(l.checkedAt)}
                          {l.stale ? " · nom, adresse, téléphone ou site ont changé depuis" : ""}
                        </p>
                      )}
                      {!l && detection && (
                        <p className="mt-1 text-xs text-muted">Détecté automatiquement : {detection.evidence}.</p>
                      )}
                      <details className="mt-2 text-sm">
                        <summary className="cursor-pointer text-accent">
                          Comment s&apos;inscrire et infos à copier
                        </summary>
                        <p className="mt-2 text-xs">
                          <b>Coût :</b> {d.costNote}
                        </p>
                        <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs">
                          {d.steps.map((x) => (
                            <li key={x}>{x}</li>
                          ))}
                        </ol>
                        <p className="mt-2 text-xs">
                          <a
                            href={d.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent underline underline-offset-2"
                          >
                            Lien officiel : {d.url}
                          </a>
                        </p>
                        <dl className="mt-2 space-y-1.5 rounded-xl border border-border bg-surface p-3 text-xs">
                          {d.fields.map((f) => {
                            const v = fieldValue(f, i);
                            return (
                              <div key={f} className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <dt className="font-medium">{FIELD_LABELS[f]}</dt>
                                  <dd className={`whitespace-pre-line break-words ${v ? "" : "text-warning"}`}>
                                    {v ?? "Donnée manquante"}
                                  </dd>
                                </div>
                                {v && <CopyButton text={v} />}
                              </div>
                            );
                          })}
                        </dl>
                        <p className="mt-2 text-xs text-muted">Synchronisation : {d.api.note}</p>
                      </details>
                      {manage && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <ActionForm
                            action={markListingAction}
                            hidden={{ establishmentId: est.id, directory: d.code, status: "en_ligne", url: url ?? "" }}
                            submit={state === "a_mettre_a_jour" ? "Corrigé" : "Inscrit et à jour"}
                            buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                          />
                          {state !== "a_faire" && state !== "non_concerne" && (
                            <ActionForm
                              action={markListingAction}
                              hidden={{ establishmentId: est.id, directory: d.code, status: "absent" }}
                              submit="Pas inscrit"
                              buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                            />
                          )}
                          {state !== "non_concerne" ? (
                            <ActionForm
                              action={markListingAction}
                              hidden={{ establishmentId: est.id, directory: d.code, status: "non_concerne" }}
                              submit="Non concerné"
                              buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                            />
                          ) : (
                            <ActionForm
                              action={markListingAction}
                              hidden={{ establishmentId: est.id, directory: d.code, status: "absent" }}
                              submit="Remettre à faire"
                              buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                            />
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {pg.pages > 1 && (
              <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-2" data-pagination>
                {pg.current > 1 && (
                  <Link
                    href={href({ p: pg.current - 1 })}
                    className="rounded-btn border border-border bg-surface px-3 py-1.5 text-sm font-medium shadow-xs hover:border-border-strong hover:bg-surface-2"
                  >
                    Précédente
                  </Link>
                )}
                {Array.from({ length: pg.pages }, (_, k) => k + 1).map((n) => (
                  <Link
                    key={n}
                    href={href({ p: n })}
                    aria-current={n === pg.current ? "page" : undefined}
                    className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-btn border px-3 py-1.5 text-sm lg:min-h-0 lg:min-w-0 ${n === pg.current ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
                  >
                    {n}
                  </Link>
                ))}
                {pg.current < pg.pages && (
                  <Link
                    href={href({ p: pg.current + 1 })}
                    className="rounded-btn border border-border bg-surface px-3 py-1.5 text-sm font-medium shadow-xs hover:border-border-strong hover:bg-surface-2"
                  >
                    Suivante
                  </Link>
                )}
              </nav>
            )}
            <p className="mt-3 text-xs text-muted">
              La fiche Google reliée est relue automatiquement (Réglages ›{" "}
              <Link href="/administration/connexions" className="text-accent underline underline-offset-2">
                Connexions
              </Link>
              ). Les positions dans Google ne sont pas lues : Search Console n&apos;est pas relié.
            </p>
          </Card>
        </PhoneFold>
      </div>

      {p?.publicSlug && (
        <Card className="mt-6" data-public-page={p.publicEnabled ? "en-ligne" : "retiree"}>
          <CardTitle>Page publique du restaurant</CardTitle>
          <p className="mb-3 text-sm text-muted">
            {p.publicEnabled ? (
              <>
                {pageSeen
                  ? "En ligne, visible de tous et de Google :"
                  : "Mise en ligne, mais cachée : une société de test n'est jamais montrée au public."}{" "}
                <a
                  href={publicRestaurantUrl(p.publicSlug)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-accent underline underline-offset-2"
                >
                  {publicRestaurantUrl(p.publicSlug)}
                </a>
                . Adresse, horaires et contact suivent cette fiche.
              </>
            ) : (
              "Retirée d'internet. Remise en ligne, elle garde la même adresse."
            )}
          </p>
          {manage && (
            <ActionForm
              action={setPublicPageAction}
              hidden={{ establishmentId: est.id, enabled: p.publicEnabled ? "0" : "1" }}
              submit={p.publicEnabled ? "Retirer la page" : "Remettre en ligne"}
              confirm={
                p.publicEnabled
                  ? "Retirer la page d'internet ? Les liens déjà partagés ne marcheront plus tant qu'elle est retirée."
                  : undefined
              }
              buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
            />
          )}
        </Card>
      )}
    </Fragment>
  );
}
