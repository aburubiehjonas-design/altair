/**
 * Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et d'événement datés, proposés automatiquement
 * aux demandes de groupe et repris ligne à ligne dans le devis ; coût matière estimé depuis les fiches techniques liées.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { availability, perPersonTtc } from "@/lib/set-menus/rules";

/** Menus de groupe et d'événement montrés sur le formulaire public de demande de groupe (en cours ou à venir). */
export async function publicGroupMenus(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  // Appelée sans session (page publique) : filtrée par organisation et établissement de la page en ligne.
  const sm = schema.setMenus;
  const rows = await dbx
    .select()
    .from(sm)
    .where(
      and(
        eq(sm.organizationId, organizationId),
        eq(sm.establishmentId, establishmentId),
        eq(sm.active, true),
        inArray(sm.category, ["groupe", "evenement"]),
      ),
    )
    .orderBy(asc(sm.availableFrom), asc(sm.name));
  return rows
    .filter((m) => ["permanent", "en_cours", "a_venir"].includes(availability(m, today)))
    .map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      occasion: m.occasion,
      description: m.description,
      perPerson: perPersonTtc(m.lines).round().toFixed(),
      minGuests: m.minGuests,
      maxGuests: m.maxGuests,
      availableFrom: m.availableFrom,
      availableTo: m.availableTo,
    }));
}
