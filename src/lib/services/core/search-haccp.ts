/** Recherche générale : équipements et lots HACCP. */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { trouveMots } from "@/lib/format/sans-accent";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { typedDay } from "@/lib/search/days";
import { estIban, peutEtreUnLot, sansMesure } from "@/lib/search/numbers";
import { EQUIPMENT_KINDS, equipmentKindLabel } from "@/lib/haccp/rules";
import { type Recherche } from "@/lib/services/core/search-commun";
import { visitedBy } from "@/lib/services/core/search-securite";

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
  ["friteuse", "friteuse"],
  ["four", "four"],
  ["piano plaques grill salamandre", "cuisson"],
  ["lave-vaisselle lave-verres", "lave_vaisselle"],
  ["hotte extraction", "hotte"],
  ["machine à café", "machine_cafe"],
  ["machine à glaçons", "machine_glacons"],
  ["climatisation chauffage", "climatisation"],
];
/** Équipements dont la température se relève : leur page est dans HACCP. Les autres n'y ont rien à relever. */
const RELEVES = new Set(EQUIPMENT_KINDS.filter((k) => k.min !== null || k.max !== null).map((k) => k.code as string));
/** Équipements HACCP, et recherche de lot quand la saisie contient un chiffre. */
export function chercherHaccp(r: Recherche) {
  const { today, dbx, family, q, montant, can, org, ests, estIn, memeCode, tasks, chercher } = r;
  if (can("haccp.view") || can("maintenance.view")) {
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
          brand: E.brand,
          model: E.model,
          serial: E.serialNumber,
          partner: E.servicePartner,
        })
        .from(E)
        .where(
          and(
            eq(E.organizationId, org),
            estIn(E.establishmentId),
            isNull(E.archivedAt),
            or(
              contientMots([E.name, E.location], q),
              // Lu sur la plaque de l'appareil, ou demandé par le dépanneur (C08-287).
              contientMots([E.name, E.brand, E.model, E.serialNumber], q),
              memeCode(E.serialNumber),
              // « Froid Fictif » : tout ce que cette société suit ou a déjà réparé (C06-391).
              ...(can("maintenance.view")
                ? [contientMots([E.servicePartner], q), visitedBy(dbx, org, "equipment", E.id, q)]
                : []),
              ...(kindLike.length ? [inArray(E.kind, kindLike as (typeof E.kind._.data)[])] : []),
            ),
          ),
        )
        .orderBy(pertinence(E.name, q), asc(E.name))
        .limit(max)
        .then((rows) => ({
          key: "haccp",
          label: "Équipements",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            // Marque et numéro seulement quand c'est eux qui ont été tapés : la liste des frigos reste courte.
            detail: [
              equipmentKindLabel(x.kind),
              x.location,
              ...(trouveMots(`${x.name} ${x.location ?? ""} ${equipmentKindLabel(x.kind)}`, q)
                ? []
                : [
                    [x.brand, x.model].filter(Boolean).join(" "),
                    x.serial && `n° de série ${x.serial}`,
                    can("maintenance.view") && x.partner && trouveMots(x.partner, q) && `suivi par ${x.partner}`,
                  ]),
            ]
              .filter(Boolean)
              .join(" · "),
            // Un four ou une hotte s'ouvre sur sa fiche (pannes, entretien, garantie), un frigo sur ses relevés (C06-236).
            href:
              can("maintenance.view") && (!RELEVES.has(x.kind) || !can("haccp.view"))
                ? `/administratif/pannes/${x.id}`
                : `/haccp/equipements?e=${x.est}#equipement-${x.id}`,
            est: x.est,
          })),
        })),
    );
    // « 15 décembre » est une date, pas un numéro de lot ; « 15/12 » peut être les deux.
    // Un montant (« 48,50 € », pas « 12.26 ») n'est pas un numéro de lot non plus, et « lot n° L-42 » cherche L-42 (C08-248).
    const lot = q.replace(/^(?:n°\s?(?:de\s)?|num[ée]ro\s(?:de\s)?)?lot(?:\s?n°)?\s*:?\s+(?=\S*\d)/i, "");
    // La page des lots demande le droit HACCP : suivre l'entretien du matériel ne suffit pas.
    if (
      can("haccp.view") &&
      !family &&
      !(montant && /[,€]|eur/i.test(q)) &&
      // Une quantité ou une température (« 2 kg de beurre », « 3 °C ») et un IBAN non plus (C08-258).
      /\d/.test(sansMesure(q)) &&
      !estIban(q) &&
      !(/\p{L}/u.test(q) && typedDay(q, today)) &&
      peutEtreUnLot(lot)
    )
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
