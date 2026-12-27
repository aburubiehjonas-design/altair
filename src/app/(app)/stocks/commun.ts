import type { AccessContext } from "@/lib/auth/permissions";
import { comparableEstablishment } from "@/lib/services/purchasing/theoretical-stock";

/** Page Stock : date commune à ses blocs. */
export const day = (d: string) => d.split("-").reverse().join("/");

/**
 * Restaurant d'une page du stock : celui que la personne a choisi, sinon le premier qui a assez d'inventaires validés (C03-306).
 * Toutes les pages du stock passent par ici : l'une montrait un restaurant, la suivante un autre (C03-316).
 */
export const restaurantDuStock = async (
  ctx: AccessContext,
  scope: { auto: boolean; establishments: readonly { id: string }[]; establishmentIds: string[] },
  inventaires: 1 | 2 = 1,
): Promise<string | undefined> =>
  scope.auto
    ? comparableEstablishment(
        ctx,
        scope.establishments.map((e) => e.id),
        inventaires,
      )
    : scope.establishmentIds[0];
