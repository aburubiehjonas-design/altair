import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { LongList } from "@/components/ui/long-list";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  listFamilies,
  listServicePeriods,
  listUnmappedLabels,
  since90Days,
} from "@/lib/services/finance/sales-settings";
import { Alert, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import {
  archiveFamilyAction,
  deleteRuleAction,
  deleteServiceAction,
  saveFamilyAction,
  saveServiceAction,
  setRuleAction,
  suggestedFamiliesAction,
} from "./actions";

export const metadata: Metadata = { title: "Réglages des ventes" };

const input =
  "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted";
const small =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

export default async function SalesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "sales.import");
  const orgWide = s.ctx.establishmentIds === null;
  const [{ families, rules }, periods, unmapped] = await Promise.all([
    listFamilies(s.ctx),
    listServicePeriods(s.ctx, scope.establishmentIds),
    listUnmappedLabels(s.ctx, scope.establishmentIds, since90Days(todayParis())),
  ]);
  const famName = new Map(families.map((f) => [f.id, f.name]));
  const canFamilies = canEdit && orgWide;
  const familyOptions = families.map((f) => (
    <option key={f.id} value={f.id}>
      {f.name}
    </option>
  ));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Réglages des ventes"
        description="Vos familles de produits et vos horaires de service. Ils servent à lire toutes vos ventes, même passées : aucune vente n'est modifiée, et chaque changement est noté au journal."
      />
      {!canEdit && <Alert tone="info" title="Votre rôle permet la consultation des réglages, pas leur modification." />}
      {canEdit && !orgWide && (
        <Alert
          tone="info"
          title="Les familles valent pour toute l'organisation : seuls les membres sans restriction d'établissement peuvent les modifier."
        />
      )}

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint="Elles rangent vos produits dans Résultat › Ventes par famille.">Familles</CardTitle>
          {families.length === 0 ? (
            <EmptyState title="Aucune famille">
              Sans famille, les ventes par famille restent «&nbsp;Donnée manquante&nbsp;».
              {canFamilies && (
                <ActionForm
                  action={suggestedFamiliesAction}
                  submit="Créer les familles proposées"
                  pending="Création…"
                  className="mt-3"
                  buttonClass={small}
                >
                  <p className="text-xs text-muted">
                    Cuisine, Boissons sans alcool, Boissons alcoolisées, Desserts, Autres. Aucune correspondance
                    n&apos;est créée.
                  </p>
                </ActionForm>
              )}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {families.map((f) => (
                <li key={f.id} className="flex flex-wrap items-end gap-2 py-2" data-family={f.name}>
                  {canFamilies ? (
                    <>
                      <ActionForm
                        action={saveFamilyAction}
                        hidden={{ id: f.id }}
                        submit="Renommer"
                        className="flex flex-1 basis-48 items-end gap-2 space-y-0"
                        buttonClass={small}
                      >
                        <label className="sr-only" htmlFor={`fam-${f.id}`}>
                          Nom
                        </label>
                        <input
                          id={`fam-${f.id}`}
                          name="name"
                          defaultValue={f.name}
                          maxLength={60}
                          required
                          className={input}
                        />
                      </ActionForm>
                      <ActionForm
                        action={archiveFamilyAction}
                        hidden={{ id: f.id }}
                        submit="Archiver"
                        confirm={`Archiver « ${f.name} » ? Ses ventes passeront en « Non classé ».`}
                        className="space-y-0"
                        buttonClass={small}
                      />
                    </>
                  ) : (
                    <span className="text-sm">{f.name}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canFamilies && (
            <ActionForm action={saveFamilyAction} submit="Ajouter la famille" reset className="mt-4">
              <label htmlFor="fam-new" className="mb-1.5 block text-meta font-medium text-fg">
                Nouvelle famille
              </label>
              <input id="fam-new" name="name" maxLength={60} required placeholder="Ex. Vins" className={input} />
            </ActionForm>
          )}
        </Card>

        <Card>
          <CardTitle hint="Règle produit prioritaire sur la règle catégorie ; sinon « Non classé ».">
            Correspondances
          </CardTitle>
          {rules.length === 0 ? (
            <p className="text-sm text-muted">Aucune correspondance.</p>
          ) : (
            <div className="overflow-x-auto">
              <PhoneTable className={`${tableClass} [&_th.text-right]:text-right`}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Libellé</th>
                    <th>Famille</th>
                    {canFamilies && (
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td className="text-xs">{r.matchKind === "product" ? "Produit" : "Catégorie"}</td>
                      <td>{r.matchLabel}</td>
                      <td>{famName.get(r.familyId) ?? <span className="text-muted">famille archivée</span>}</td>
                      {canFamilies && (
                        <td>
                          <ActionForm
                            action={deleteRuleAction}
                            hidden={{ id: r.id }}
                            submit="Retirer"
                            confirm={`Retirer « ${r.matchLabel} » ? Ses ventes, passées comprises, ne seront plus classées par cette correspondance.`}
                            className="space-y-0"
                            buttonClass={small}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          )}
          {canFamilies && families.length > 0 && (
            <ActionForm action={setRuleAction} submit="Enregistrer la correspondance" reset className="mt-4">
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor="r-kind" className="mb-1.5 block text-meta font-medium text-fg">
                    Type
                  </label>
                  <select id="r-kind" name="kind" className={input}>
                    <option value="category">Catégorie</option>
                    <option value="product">Produit</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="r-label" className="mb-1.5 block text-meta font-medium text-fg">
                    Libellé
                  </label>
                  <input id="r-label" name="label" list="r-labels" required maxLength={120} className={input} />
                </div>
                <div>
                  <label htmlFor="r-fam" className="mb-1.5 block text-meta font-medium text-fg">
                    Famille
                  </label>
                  <select id="r-fam" name="familyId" required className={input}>
                    {familyOptions}
                  </select>
                </div>
              </div>
              <datalist id="r-labels">
                {[...unmapped.categories, ...unmapped.products].map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
            </ActionForm>
          )}
          <div className="mt-4 text-xs">
            <p className="font-medium">Non classés vus ces 90 jours</p>
            {unmapped.categories.length + unmapped.products.length === 0 ? (
              <p className="text-muted">Aucun.</p>
            ) : (
              <p className="text-muted">
                {unmapped.categories.length > 0 && <>Catégories : {unmapped.categories.slice(0, 30).join(", ")}. </>}
                {unmapped.products.length > 0 && (
                  <>
                    Produits : {unmapped.products.slice(0, 30).join(", ")}
                    {unmapped.products.length > 30 ? "…" : ""}.
                  </>
                )}
              </p>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardTitle hint="Quand le fichier ne dit pas si c'était le midi ou le soir, ALTAIR le trouve avec l'heure de la vente. Un service peut finir après minuit (22:00 → 02:00) ; deux services ne se chevauchent pas.">
          Horaires de service
        </CardTitle>
        {/* Grand groupe : un formulaire par restaurant, 63 à la suite. Recherche et 20 lignes d'abord (C07-128). */}
        <LongList
          placeholder="Chercher un restaurant"
          empty="Aucun restaurant ne correspond."
          filterClassName="mb-1"
          itemClassName="py-4"
          rows={scope.establishments
            .filter((e) => scope.establishmentIds.includes(e.id))
            .map((e) => {
              const mine = periods.filter((p) => p.establishmentId === e.id);
              return {
                id: e.id,
                search: e.name,
                node: (
                  <div data-service-establishment={e.id}>
                    <h3 className="text-body font-semibold text-fg">{e.name}</h3>
                    {mine.length === 0 ? (
                      <p className="text-xs text-muted">
                        Aucun horaire : le service n&apos;est pas déduit de l&apos;heure.
                      </p>
                    ) : (
                      <ul className="mt-1 divide-y divide-border">
                        {mine.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-end gap-2 py-2">
                            {canEdit ? (
                              <>
                                <ActionForm
                                  action={saveServiceAction}
                                  hidden={{ id: p.id, establishmentId: e.id }}
                                  submit="Modifier"
                                  className="flex flex-1 flex-wrap items-end gap-2 space-y-0"
                                  buttonClass={small}
                                >
                                  <input
                                    aria-label="Nom"
                                    name="name"
                                    defaultValue={p.name}
                                    maxLength={40}
                                    required
                                    className={`${input} w-32`}
                                  />
                                  <input
                                    aria-label="Début"
                                    name="start"
                                    type="time"
                                    defaultValue={p.startTime}
                                    required
                                    className={`${input} w-28`}
                                  />
                                  <input
                                    aria-label="Fin"
                                    name="end"
                                    type="time"
                                    defaultValue={p.endTime}
                                    required
                                    className={`${input} w-28`}
                                  />
                                </ActionForm>
                                <ActionForm
                                  action={deleteServiceAction}
                                  hidden={{ id: p.id, establishmentId: e.id }}
                                  submit="Supprimer"
                                  confirm={`Supprimer « ${p.name} » ? Les ventes, passées comprises, ne seront plus rangées dans ce service d'après leur heure.`}
                                  className="space-y-0"
                                  buttonClass={small}
                                />
                              </>
                            ) : (
                              <span className="text-sm">
                                {p.name} : {p.startTime} → {p.endTime}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canEdit && (
                      <ActionForm
                        action={saveServiceAction}
                        hidden={{ establishmentId: e.id }}
                        submit="Ajouter le service"
                        reset
                        className="mt-3 flex flex-wrap items-end gap-2 space-y-0 [&>button]:h-10 max-sm:[&>div]:flex-1"
                        buttonClass={small}
                      >
                        <div>
                          <label htmlFor={`sv-n-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
                            Service
                          </label>
                          <input
                            id={`sv-n-${e.id}`}
                            name="name"
                            maxLength={40}
                            required
                            placeholder="Midi"
                            className={`${input} w-32`}
                          />
                        </div>
                        <div>
                          <label htmlFor={`sv-s-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
                            Début
                          </label>
                          <input id={`sv-s-${e.id}`} name="start" type="time" required className={`${input} w-28`} />
                        </div>
                        <div>
                          <label htmlFor={`sv-e-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
                            Fin
                          </label>
                          <input id={`sv-e-${e.id}`} name="end" type="time" required className={`${input} w-28`} />
                        </div>
                      </ActionForm>
                    )}
                  </div>
                ),
              };
            })}
        />
      </Card>
    </>
  );
}
