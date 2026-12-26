/** Page Ventes : modèles de fichier et règles à suivre. */
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { SALES_TEMPLATE_HEADERS } from "@/lib/imports/sales-csv";
import { SALES_V2_COLUMNS } from "@/lib/imports/sales-csv-v2";

export function ModelesFichier() {
  return (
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
        Seulement si votre caisse n&apos;exporte rien : remplissez un de ces modèles. Le détaillé ajoute l&apos;heure,
        les produits, les remises et les paiements.
      </p>
      <details className="mt-3" data-format-help>
        <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">Règles du fichier</summary>
        <p className="mt-2 text-xs text-muted">
          Séparateur point-virgule, virgule ou tabulation. Décimales avec virgule ou point. Dates AAAA-MM-JJ ou
          JJ/MM/AAAA. En détection automatique, un fichier est lu comme détaillé seulement s&apos;il a une colonne{" "}
          <code>type_ligne</code> (comme le modèle détaillé), sinon comme simple ; vous pouvez aussi choisir le format.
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
      <ModeleDetaille />
      <p className="mt-3 text-xs text-muted">
        L&apos;export d&apos;origine de Cashpad n&apos;a pas encore pu être essayé : associez ses colonnes au premier
        import.
      </p>
    </Card>
  );
}

function ModeleDetaille() {
  return (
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
          Une ligne par article vendu. <code>reference</code> est le <strong>numéro de ticket</strong>, identique sur
          toutes les lignes du ticket.
        </li>
        <li>
          <code>montant_ttc</code> est l&apos;encaissé <strong>net</strong>, après remise et offert.{" "}
          <code>remise_ttc</code> et <code>offert_ttc</code> sont des informations : elles ne sont pas retirées une
          seconde fois du chiffre d&apos;affaires.
        </li>
        <li>
          <code>couverts</code> vaut pour le ticket : répétez la même valeur ou mettez-la sur une seule ligne.
        </li>
        <li>
          Un ticket payé avec plusieurs moyens : ajoutez des lignes <code>type_ligne = paiement</code> (date, reference,
          mode_paiement, montant_ttc). Leur somme doit égaler le total du ticket au centime près.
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
  );
}
