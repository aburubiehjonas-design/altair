/** Réglages des ventes : produits et catégories rangés dans une famille. */
import { pluriel } from "@/lib/format/pluriel";
import { PhoneTable } from "@/components/ui/phone-table";
import { listFamilies, listUnmappedLabels } from "@/lib/services/finance/sales-settings";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { deleteRuleAction, setRuleAction } from "./actions";
import { input, small } from "./styles";

type Familles = Awaited<ReturnType<typeof listFamilies>>;

export function Correspondances({
  families,
  rules,
  unmapped,
  canFamilies,
}: {
  families: Familles["families"];
  rules: Familles["rules"];
  unmapped: NonClasses;
  canFamilies: boolean;
}) {
  const famName = new Map(families.map((f) => [f.id, f.name]));
  return (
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
      {canFamilies && families.length > 0 && <NouvelleCorrespondance families={families} unmapped={unmapped} />}
      <div className="mt-4 text-xs">
        <p className="font-medium">Non classés vus ces 90 jours</p>
        {unmapped.categories.length + unmapped.products.length === 0 ? (
          <p className="text-muted">Aucun.</p>
        ) : (
          <p className="text-muted">
            {unmapped.categories.length > 0 && <>Catégories : {extrait(unmapped.categories)}. </>}
            {unmapped.products.length > 0 && <>Produits : {extrait(unmapped.products)}.</>}
          </p>
        )}
      </div>
    </Card>
  );
}

/** Les 30 premiers libellés, puis le nombre restant : une liste coupée sans le dire passait pour complète (C12-160). */
const extrait = (l: string[]) =>
  l.slice(0, 30).join(", ") + (l.length > 30 ? ` et ${pluriel(l.length - 30, "autre")}` : "");

type NonClasses = Awaited<ReturnType<typeof listUnmappedLabels>>;

function NouvelleCorrespondance({ families, unmapped }: { families: Familles["families"]; unmapped: NonClasses }) {
  const familyOptions = families.map((f) => (
    <option key={f.id} value={f.id}>
      {f.name}
    </option>
  ));
  return (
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
  );
}
