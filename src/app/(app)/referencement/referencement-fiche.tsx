import { DESCRIPTION_MAX, LINK_KEYS, PRICE_RANGES, hoursText } from "@/lib/seo/rules";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { saveSeoAction } from "./actions";
import { GoogleSections } from "./google-sections";
import { formatPhone } from "@/lib/contact";
import { PhoneFold } from "@/components/ui/phone-fold";
import { btn, area } from "./referencement-commun";
import type { SeoPageData } from "./referencement-donnees";

/** La fiche publique, reliée ou non à Google. */
export function PublicSheet({
  est,
  fbLinked,
  g,
  ga,
  gf,
  gg,
  i,
  keywords,
  manage,
  meta,
  p,
}: {
  est: SeoPageData["est"];
  fbLinked: SeoPageData["fbLinked"];
  g: SeoPageData["g"];
  ga: SeoPageData["ga"];
  gf: SeoPageData["gf"];
  gg: SeoPageData["gg"];
  i: SeoPageData["i"];
  keywords: SeoPageData["keywords"];
  manage: SeoPageData["manage"];
  meta: SeoPageData["meta"];
  p: SeoPageData["p"];
}) {
  return (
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
                  <p className="text-muted">Aucun service actif : créez vos services dans Marketing › Réservations.</p>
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
  );
}
