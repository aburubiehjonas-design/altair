/** Verdict d'une vérification de thermomètre, rendu par le serveur seul (à part : les écrans n'ont pas ce calcul à charger). */
import { D } from "@/lib/finance/decimal";
import { THERMO_REFERENCE, THERMO_TOLERANCE } from "./thermometers";

/** Écart à 0 °C (1 décimale) et conformité. `measured` est déjà validé par parseTemperature (« -0.4 »). */
export function thermoCheck(measured: string): { deviation: string; conform: boolean } {
  const dev = new D(measured).minus(THERMO_REFERENCE).toDecimalPlaces(1);
  return { deviation: dev.toFixed(1), conform: dev.abs().lte(THERMO_TOLERANCE) };
}
