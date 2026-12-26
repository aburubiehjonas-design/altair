/** Page Ventes : formats de caisse mémorisés. */
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { deleteImportProfileAction } from "./actions";
import { listImportProfiles } from "@/lib/services/finance/sales-import-profiles";

export function FormatsMemorises({
  profiles,
  canForgetProfile,
}: {
  profiles: Awaited<ReturnType<typeof listImportProfiles>>;
  canForgetProfile: boolean;
}) {
  return (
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
                {canForgetProfile && (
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
  );
}
