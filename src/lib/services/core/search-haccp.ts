/** Recherche générale : équipements et lots HACCP. */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { trouveMots } from "@/lib/format/sans-accent";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { typedDay } from "@/lib/search/days";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { type Recherche } from "@/lib/services/core/search-commun";

/** Mots du type d'équipement HACCP (colonne `kind`) pour chercher « congélateur » ou « frigo ». */
const HACCP_KIND_WORDS: readonly (readonly [string, string])[] = [
  ["réfrigérateur", "refrigerateur"],
  ["frigo", "refrigerateur"],
  ["chambre froide positive", "chambre_positive"],
  ["congélateur", "congelateur"],
  ["chambre froide négative", "chambre_negative"],
  ["vitrine", "vitrine"],
  ["saladette", "saladette"],
  ["cellule de refroidissement", "cellule"],
  ["maintien au chaud", "maintien_chaud"],
];
/** Équipements HACCP, et recherche de lot quand la saisie contient un chiffre. */
export function chercherHaccp(r: Recherche) {
  const { today, dbx, family, q, montant, can, org, ests, estIn, tasks, chercher } = r;
  if (can("haccp.view")) {
    // Audit 100/100 C-12 : équipements HACCP (frigo, congélateur…) par nom, type ou emplacement ; un numéro (avec un
    // chiffre) propose aussi la recherche de lot de la traçabilité.
    const E = schema.equipment;
    const kindLike = HACCP_KIND_WORDS.filter(([w]) => trouveMots(w, q)).map(([, code]) => code);
    chercher("haccp", (max) =>
      dbx
        .select({
          id: E.id,
          est: E.establishmentId,
          name: E.name,
          kind: E.kind,
          location: E.location,
        })
        .from(E)
        .where(
          and(
            eq(E.organizationId, org),
            estIn(E.establishmentId),
            isNull(E.archivedAt),
            or(
              contientMots([E.name, E.location], q),
              ...(kindLike.length ? [inArray(E.kind, kindLike as (typeof E.kind._.data)[])] : []),
            ),
          ),
        )
        .orderBy(pertinence(E.name, q), asc(E.name))
        .limit(max)
        .then((rows) => ({
          key: "haccp",
          label: "HACCP : équipements",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [equipmentKindLabel(x.kind), x.location].filter(Boolean).join(" · "),
            href: `/haccp/equipements?e=${x.est}#equipement-${x.id}`,
            est: x.est,
          })),
        })),
    );
    // « 15 décembre » est une date, pas un numéro de lot ; « 15/12 » peut être les deux.
    // Un montant (« 48,50 € », pas « 12.26 ») n'est pas un numéro de lot non plus, et « lot n° L-42 » cherche L-42 (C08-248).
    const lot = q.replace(/^(?:n°\s?(?:de\s)?|num[ée]ro\s(?:de\s)?)?lot(?:\s?n°)?\s*:?\s+(?=\S*\d)/i, "");
    if (!family && !(montant && /[,€]|eur/i.test(q)) && /\d/.test(q) && !(/\p{L}/u.test(q) && typedDay(q, today)))
      tasks.push(
        Promise.resolve({
          key: "lots",
          label: "HACCP : traçabilité",
          items: [
            {
              id: `lot:${lot}`,
              title: `Chercher le lot « ${lot} »`,
              detail: "Réceptions, étiquettes et préparations qui portent ce numéro ou ce produit",
              // Un rappel concerne tous les restaurants, même quand un seul est choisi dans l'en-tête (C08-189).
              href: `/haccp/tracabilite/lot?${new URLSearchParams({ ...(ests.length > 1 && { e: "all" }), q: lot })}`,
            },
          ],
        }),
      );
  }
}
