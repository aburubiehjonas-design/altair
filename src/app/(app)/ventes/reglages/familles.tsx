/** Réglages des ventes : familles de produits. */
import { listFamilies } from "@/lib/services/finance/sales-settings";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { archiveFamilyAction, saveFamilyAction, suggestedFamiliesAction } from "./actions";
import { input, small } from "./styles";

type Familles = Awaited<ReturnType<typeof listFamilies>>;

export function CarteFamilles({
  families,
  canFamilies,
  several,
}: {
  families: Familles["families"];
  canFamilies: boolean;
  /** Plusieurs restaurants : la page montre celui choisi en haut, les familles valent pour tous (C07-200). */
  several: boolean;
}) {
  return (
    <Card>
      <CardTitle
        hint={`${several ? "Communes à tous vos restaurants. " : ""}Elles rangent vos produits dans Résultat › Ventes par famille.`}
      >
        Familles
      </CardTitle>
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
                Cuisine, Boissons sans alcool, Boissons alcoolisées, Desserts, Autres. Aucune correspondance n&apos;est
                créée.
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
  );
}
