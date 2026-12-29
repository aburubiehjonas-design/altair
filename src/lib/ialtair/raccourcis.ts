import { relireFamille } from "./familles";
import {
  raccourcisOraux,
  raccourcisDatesEtReleves,
  raccourcisCoutsEtEquipe,
  raccourcisProduitsEtFactures,
  raccourcisJoursEtRayons,
} from "./raccourcis-debut";
import {
  raccourcisContratsEtPlanning,
  raccourcisChargesEtPaiements,
  raccourcisMargesEtReservations,
  raccourcisBanqueEtMateriel,
} from "./raccourcis-suite";
import { raccourcisEvolutions, raccourcisComparaisonsEtSalaires, raccourcisDerniers } from "./raccourcis-fin";
import { relireTournure } from "./tournures";

/** Dans cet ordre : une règle lit la phrase telle que les précédentes l'ont laissée. En déplacer une change des réponses. */
export const ETAPES = [
  raccourcisOraux,
  raccourcisDatesEtReleves,
  raccourcisCoutsEtEquipe,
  raccourcisProduitsEtFactures,
  raccourcisJoursEtRayons,
  raccourcisContratsEtPlanning,
  raccourcisChargesEtPaiements,
  raccourcisMargesEtReservations,
  raccourcisBanqueEtMateriel,
  raccourcisEvolutions,
  raccourcisComparaisonsEtSalaires,
  raccourcisDerniers,
];

/** « CA desserts novembre », comme on l'écrit au téléphone : « CA des desserts ». Sans le « des », le total répondrait. */
export const relireRaccourci = (texte: string): string =>
  ETAPES.reduce((dit, etape) => etape(dit), relireFamille(relireTournure(texte)));
