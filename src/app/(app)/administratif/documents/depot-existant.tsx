"use client";
/** Dépôt d'un document : ce que devient le fichier déjà là. */
import { Label, Select } from "@/components/ui/primitives";
import type { Depot, Piece } from "./depot-etat";

export function DejaDepose({ chosen, early, filed }: { chosen: Piece } & Pick<Depot, "early" | "filed">) {
  const twin = filed.same[0],
    newer = filed.newer[0];
  // Un papier plus ancien ne prend pas d'office la place du bon.
  const aside = !!newer && !chosen.replace;
  const why = twin ? (
    <p className="mt-1 text-xs text-muted" data-deposit-same>
      « {twin.label} » porte les mêmes dates : c&apos;est peut-être le même papier.
    </p>
  ) : newer ? (
    <p className="mt-1 text-xs text-muted" data-deposit-older>
      « {newer.label} » est plus récent que ce papier : gardez-le.
    </p>
  ) : early.length > 0 ? (
    <p className="mt-1 text-xs text-muted" data-deposit-early>
      {early.length > 1 ? "Des fichiers actuels sont encore valables" : "Le fichier actuel est encore valable"}. Si le
      nouveau commence plus tard, gardez les deux : un contrôleur aura toujours le bon.
    </p>
  ) : null;
  return (
    <>
      {chosen.code.startsWith("doc:") && chosen.docs.length > 0 && (
        <p className="text-meta text-muted sm:col-span-2">
          Le fichier précédent est gardé dans les anciennes versions.
        </p>
      )}
      {chosen.docs.length === 1 && !chosen.code.startsWith("doc:") && (
        // Les choix changent avec les dates : le bloc repart alors sur le bon, sinon plus rien n'était coché.
        <fieldset key={`${chosen.code}-${aside}-${early.length}`} className="text-sm sm:col-span-2">
          <legend className="mb-1.5 text-meta font-medium">Un fichier existe déjà</legend>
          <div className="flex flex-wrap gap-4">
            {[
              { v: `remplacer:${chosen.docs[0]!.id}`, l: "Le remplacer (l'ancien est gardé)" },
              ...early.map((d) => ({ v: `suite:${d.id}`, l: "Garder les deux, c'est la suite" })),
              { v: "ajouter", l: early.length ? "Ajouter un autre document" : "Ajouter à côté" },
            ].map((o) => (
              <label key={o.v} className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  required
                  value={o.v}
                  defaultChecked={((chosen.many || aside) && !chosen.replace) === (o.v === "ajouter")}
                />
                {o.l}
              </label>
            ))}
          </div>
          {why}
        </fieldset>
      )}
      {chosen.docs.length > 1 && (
        // Rien n'est remplacé sans avoir dit lequel : la responsabilité civile prenait la place de la multirisque.
        <div className="sm:col-span-2">
          <Label htmlFor="d-mode">{chosen.docs.length} fichiers existent déjà</Label>
          <Select
            key={`${chosen.code}-${early.length}`}
            id="d-mode"
            name="mode"
            defaultValue={chosen.replace ? `remplacer:${chosen.replace}` : "ajouter"}
          >
            <option value="ajouter">Ajouter à côté</option>
            {chosen.docs.map((d) => (
              <option key={d.id} value={`remplacer:${d.id}`}>
                Remplacer « {d.label} »
              </option>
            ))}
            {early.map((d) => (
              <option key={`suite-${d.id}`} value={`suite:${d.id}`}>
                Garder « {d.label} » et ajouter sa suite
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-muted">Un fichier remplacé est gardé dans les anciennes versions.</p>
          {why}
        </div>
      )}
    </>
  );
}
