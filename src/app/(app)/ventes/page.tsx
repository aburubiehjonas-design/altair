import { LienIci } from "@/components/ui/lien-ici";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listImportBatches } from "@/lib/services/finance/sales";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { SALES_TEMPLATE_HEADERS } from "@/lib/imports/sales-csv";
import { SALES_V2_COLUMNS } from "@/lib/imports/sales-csv-v2";
import { loadScope } from "../scope-data";
import { ImportForm } from "./import-form";
import { ActionForm } from "@/components/ui/action-form";
import { deleteImportProfileAction, revertImportAction } from "./actions";
import { listImportProfiles } from "@/lib/services/finance/sales-import-profiles";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Ventes" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const [batches, profiles] = await Promise.all([
    listImportBatches(s.ctx, scope.establishmentIds),
    listImportProfiles(s.ctx),
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const canImport = hasPermission(s.ctx, "sales.import");
  const canForgetProfile = canImport && (await coversAllEstablishments(s.ctx));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Import des ventes"
        description="Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données fiscales. Caisse reliée : les ventes arrivent toutes seules ; sinon, importez un fichier."
        actions={
          <span className="flex flex-wrap gap-2">
            <LienIci href="/ventes/caisse" className={buttonClass("primary", "sm")}>
              Caisse Cashpad
            </LienIci>
            <LienIci href="/ventes/historique" className={buttonClass("secondary", "sm")}>
              Historique mensuel
            </LienIci>
            <LienIci href="/ventes/analyse" className={buttonClass("secondary", "sm")}>
              Ventes détaillées
            </LienIci>
            <LienIci href="/ventes/tickets" className={buttonClass("secondary", "sm")}>
              Tickets
            </LienIci>
            <LienIci href="/ventes/reglages" className={buttonClass("secondary", "sm")}>
              Réglages (familles, services)
            </LienIci>
          </span>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardTitle hint="Déposez le fichier de votre caisse (Excel ou CSV) tel quel : vous associez les colonnes une seule fois. Les exports « Synthèse » de Cashpad vont dans l'historique mensuel. Une seule ligne fausse, et rien n'est importé : ALTAIR vous dit laquelle.">
            Nouvel import
          </CardTitle>
          {!scope.establishments.length ? (
            <EmptyState title="Aucun établissement accessible" />
          ) : canImport ? (
            <ImportForm
              establishments={scope.establishments}
              defaultEstablishment={scope.selection === "all" ? scope.establishments[0]!.id : scope.selection}
            />
          ) : (
            <Alert tone="info" title="Votre rôle permet la consultation mais pas l'import." />
          )}
        </Card>
        <Card className="max-sm:[&>header]:flex-col">
          <CardTitle
            action={
              <span className="flex shrink-0 gap-2">
                <a href="/ventes/modele" className={buttonClass("secondary", "sm") + " whitespace-nowrap"}>
                  Simple (v1)
                </a>
                <a href="/ventes/modele?format=v2" className={buttonClass("secondary", "sm") + " whitespace-nowrap"}>
                  Détaillé (v2)
                </a>
              </span>
            }
          >
            Préparer un fichier soi-même
          </CardTitle>
          <p className="text-sm text-muted">
            Seulement si votre caisse n&apos;exporte rien : remplissez un de ces modèles. Le détaillé ajoute
            l&apos;heure, les produits, les remises et les paiements.
          </p>
          <details className="mt-3" data-format-help>
            <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
              Règles du fichier
            </summary>
            <p className="mt-2 text-xs text-muted">
              Séparateur point-virgule, virgule ou tabulation. Décimales avec virgule ou point. Dates AAAA-MM-JJ ou
              JJ/MM/AAAA. En détection automatique, un fichier est lu comme détaillé seulement s&apos;il a une colonne{" "}
              <code>type_ligne</code> (comme le modèle détaillé), sinon comme simple ; vous pouvez aussi choisir le
              format.
            </p>
          </details>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
              Colonnes du modèle simple (v1)
            </summary>
            <ul className="mt-2 grid grid-cols-2 gap-1 text-xs">
              {SALES_TEMPLATE_HEADERS.map((h) => (
                <li key={h}>
                  <code className="text-fg">{h}</code>{" "}
                  <span className="text-muted">
                    {["date", "reference", "montant_ttc", "taux_tva"].includes(h) ? "obligatoire" : "optionnel"}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">
              Contrôles : TVA reconnue (20 / 10 / 5,5 / 2,1 / 0 %), cohérence HT/TTC à 1 centime, dates réelles et non
              futures, doublons dans le fichier, fichier déjà importé, ventes déjà présentes.
            </p>
          </details>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
              Colonnes du modèle détaillé (v2)
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
              <li>
                Gardez la colonne <code>type_ligne</code> (même vide = article) pour que le fichier soit reconnu, ou
                choisissez « Détaillé (v2) » dans le formulaire.
              </li>
              <li>
                Une ligne par article vendu. <code>reference</code> est le <strong>numéro de ticket</strong>, identique
                sur toutes les lignes du ticket.
              </li>
              <li>
                <code>montant_ttc</code> est l&apos;encaissé <strong>net</strong>, après remise et offert.{" "}
                <code>remise_ttc</code> et <code>offert_ttc</code> sont des informations : elles ne sont pas retirées
                une seconde fois du chiffre d&apos;affaires.
              </li>
              <li>
                <code>couverts</code> vaut pour le ticket : répétez la même valeur ou mettez-la sur une seule ligne.
              </li>
              <li>
                Un ticket payé avec plusieurs moyens : ajoutez des lignes <code>type_ligne = paiement</code> (date,
                reference, mode_paiement, montant_ttc). Leur somme doit égaler le total du ticket au centime près.
              </li>
              <li>
                <code>heure</code> (ex. 12:30) permet les ventes par heure et, avec les horaires réglés, par service.{" "}
                <code>canal</code> : sur place, à emporter, livraison, click and collect, autre.
              </li>
              <li>
                Colonne absente : information non fournie («&nbsp;Donnée manquante&nbsp;»). Cellule vide de remise ou
                d&apos;offert : 0,00 €.
              </li>
            </ul>
            <div className="mt-2 overflow-x-auto">
              <PhoneTable className={tableClass} data-testid="sales-v2-columns">
                <thead>
                  <tr>
                    <th>Colonne</th>
                    <th>Obligatoire</th>
                    <th>Description</th>
                    <th>Exemple</th>
                  </tr>
                </thead>
                <tbody>
                  {SALES_V2_COLUMNS.map((c) => (
                    <tr key={c.name}>
                      <td>
                        <code className="text-fg">{c.name}</code>
                      </td>
                      <td className="text-xs">
                        {c.required === "oui"
                          ? "oui"
                          : c.required === "article"
                            ? "oui (article)"
                            : c.required === "paiement"
                              ? "oui (paiement)"
                              : "non"}
                      </td>
                      <td className="text-xs text-muted">{c.description}</td>
                      <td className="num text-xs">{c.example}</td>
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </details>
          <p className="mt-3 text-xs text-muted">
            L&apos;export d&apos;origine de Cashpad n&apos;a pas encore pu être essayé : associez ses colonnes au
            premier import.
          </p>
        </Card>
      </div>
      <Card className="mt-6" data-section="import-profiles">
        <CardTitle hint="Un export de caisse d'un autre format est associé une seule fois aux colonnes ALTAIR ; les fichiers suivants du même format sont ensuite importés automatiquement, avec tous les contrôles.">
          Formats de caisse mémorisés
        </CardTitle>
        {profiles.length === 0 ? (
          <p className="text-sm text-muted">
            Aucun pour le moment. Importez un export de votre caisse tel quel : ALTAIR vous proposera l&apos;association
            de ses colonnes.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={`${tableClass} [&_th.text-right]:text-right`}>
              <thead>
                <tr>
                  <th>Profil</th>
                  <th>Colonnes associées</th>
                  <th className="text-right">Imports</th>
                  <th>Dernier usage</th>
                  {canImport && (
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {profiles.map((p) => {
                  const cols = Object.entries((p.mapping as { columns?: Record<string, string> }).columns ?? {});
                  return (
                    <tr key={p.id} data-profile={p.name}>
                      <td className="font-medium">{p.name}</td>
                      <td className="text-xs text-muted">{cols.map(([k, v]) => `${v} → ${k}`).join(" · ")}</td>
                      <td className="num text-right">{p.useCount}</td>
                      <td className="num text-xs">
                        {p.lastUsedAt
                          ? p.lastUsedAt.toLocaleString("fr-FR", {
                              timeZone: "Europe/Paris",
                              dateStyle: "short",
                              timeStyle: "short",
                            })
                          : "—"}
                      </td>
                      {canForgetProfile && (
                        <td>
                          <ActionForm
                            action={deleteImportProfileAction}
                            hidden={{ id: p.id }}
                            submit="Oublier"
                            pending="…"
                            confirm={`Oublier le profil « ${p.name} » ? Le prochain fichier de ce format demandera à nouveau l'association des colonnes.`}
                            buttonClass="text-xs text-danger hover:underline"
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>
      <Card className="mt-6">
        <CardTitle hint="Les 50 derniers imports, avec leur date et leur auteur.">Historique des imports</CardTitle>
        {batches.length === 0 ? (
          <EmptyState title="Aucun import pour le moment">
            Chaque fichier de caisse importé apparaîtra ici, avec sa date et la personne qui l&apos;a envoyé.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable
              className={`${tableClass} [&_tbody_td]:px-2.5 [&_thead_th]:px-2.5 [&_th.text-right]:text-right`}
            >
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Établissement</th>
                  <th>Fichier</th>
                  <th>Format</th>
                  <th>Période</th>
                  <th className="text-right">Lignes</th>
                  <th className="text-right">Total TTC</th>
                  <th>Par</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {batches.map(({ b, by }) => (
                  <tr key={b.id}>
                    <td className="num whitespace-nowrap">
                      {b.createdAt.toLocaleString("fr-FR", {
                        timeZone: "Europe/Paris",
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </td>
                    <td>{estName.get(b.establishmentId)}</td>
                    <td className="max-w-40 truncate" title={`SHA-256 ${b.fileSha256}`}>
                      {b.fileName}
                    </td>
                    <td className="text-xs">
                      {b.source === "cashpad"
                        ? "Caisse Cashpad"
                        : b.source === "csv_altair_v2"
                          ? `Détaillé${b.paymentCount ? ` · ${pluriel(b.paymentCount.toLocaleString("fr-FR"), "paiement")}` : ""}`
                          : "Simple"}
                    </td>
                    <td className="num whitespace-nowrap">
                      {b.periodFrom === b.periodTo ? day(b.periodFrom) : `${day(b.periodFrom)} → ${day(b.periodTo)}`}
                    </td>
                    <td className="num text-right">{b.rowCount.toLocaleString("fr-FR")}</td>
                    <td className="num text-right">{formatEUR(Money.of(b.totalTtc))}</td>
                    <td>{by}</td>
                    <td className="min-w-36" data-batch={b.fileName}>
                      {b.status === "reverted" ? (
                        <span className="text-xs text-muted">
                          Annulé le{" "}
                          {b.revertedAt?.toLocaleString("fr-FR", {
                            timeZone: "Europe/Paris",
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </span>
                      ) : canImport ? (
                        <details>
                          <summary className="cursor-pointer whitespace-nowrap text-xs font-medium text-accent">
                            Annuler l&apos;import
                          </summary>
                          <ActionForm
                            action={revertImportAction}
                            hidden={{ id: b.id }}
                            submit="Retirer ces ventes"
                            pending="Annulation…"
                            className="mt-2"
                            confirm={`Retirer les ${pluriel(b.rowCount, "ligne")} de « ${b.fileName} » d'ALTAIR ? Cashpad n'est pas modifié ; le fichier pourra être réimporté.`}
                            buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-danger/40 bg-surface px-3 text-xs font-semibold text-danger shadow-xs hover:border-danger hover:bg-danger/8"
                          >
                            <label htmlFor={`rv-${b.id}`} className="mb-1.5 block text-meta font-medium text-fg">
                              Motif (gardé au journal)
                            </label>
                            <input
                              id={`rv-${b.id}`}
                              name="reason"
                              required
                              minLength={3}
                              maxLength={300}
                              placeholder="Ex. mauvais établissement"
                              className="h-10 w-full min-w-44 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs"
                            />
                          </ActionForm>
                        </details>
                      ) : (
                        <span className="text-xs text-success">Importé</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>
    </>
  );
}
