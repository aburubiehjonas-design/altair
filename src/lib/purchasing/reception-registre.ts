/**
 * Réception d'une commande : ce que chaque ligne du formulaire verse au registre HACCP des livraisons.
 * Champs : `rq` quantité, `rk` type de date, `rd` date limite, `rl` n° de lot, `rt` température, `rc` catégorie.
 */
import { parseTemperature, TemperatureInputError } from "@/lib/haccp/rules";

type Formulaire = { get(name: string): unknown };
const lire = (f: Formulaire, champ: string, lineId: string) => {
  const v = f.get(`${champ}:${lineId}`);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Date limite versée au registre, qui la lit comme une DLC. Une DDM passée n'est pas un danger en soi : elle y ouvrait un écart
 * « DLC dépassée » (C01-388). Elle reste notée avec le lot du stock.
 */
export function dlcDuRegistre(f: Formulaire, lineId: string, receivedDate: string): string | null {
  const date = lire(f, "rd", lineId);
  if (!date || (lire(f, "rk", lineId) === "ddm" && date < receivedDate)) return null;
  return date;
}

/**
 * N° de lot notés sans température ni date limite (C01-386) : le registre ne prenait que les produits mesurés, et le stock que
 * les lots datés. Ce lot n'était gardé nulle part, sans que personne ne le sache.
 */
export function lotsSansDate(f: Formulaire, lineIds: readonly string[], mesures: ReadonlySet<string>) {
  return lineIds.flatMap((lineId) => {
    const lotNumber = lire(f, "rl", lineId);
    const garde = mesures.has(lineId) || !!lire(f, "rd", lineId);
    return lotNumber && !garde && /[1-9]/.test(lire(f, "rq", lineId)) ? [{ lineId, lotNumber }] : [];
  });
}

/**
 * Température que le registre ne saura pas lire (« 3,,5 »), dite avant d'enregistrer la réception (C01-391). Refusée après, elle
 * faisait perdre les mesures de tous les produits de la livraison.
 */
export function temperatureIllisible(f: Formulaire, lineIds: readonly string[]): string | null {
  for (const id of lineIds) {
    const t = lire(f, "rt", id);
    if (!t) continue;
    try {
      parseTemperature(t);
    } catch (e) {
      if (e instanceof TemperatureInputError) return `${e.message}. Rien n'est enregistré : corrigez-la, puis validez.`;
      throw e;
    }
  }
  return null;
}
