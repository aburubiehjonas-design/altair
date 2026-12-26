import type { EquipmentKind } from "@/lib/haccp/rules";

/**
 * Équipements courants d'une cuisine, sans relevé de température : cochés et ajoutés ensemble dans un restaurant neuf, au lieu
 * d'un formulaire chacun (C06-190). Rien n'est coché d'avance ; tout se renomme ensuite sur la fiche.
 */
export const COMMON_EQUIPMENT: readonly { code: EquipmentKind; name: string; location: string }[] = [
  { code: "hotte", name: "Hotte", location: "Cuisine" },
  { code: "four", name: "Four", location: "Cuisine" },
  { code: "cuisson", name: "Piano de cuisson", location: "Cuisine" },
  { code: "friteuse", name: "Friteuse", location: "Cuisine" },
  { code: "lave_vaisselle", name: "Lave-vaisselle", location: "Cuisine" },
  { code: "machine_cafe", name: "Machine à café", location: "Bar" },
  { code: "machine_glacons", name: "Machine à glaçons", location: "Bar" },
  { code: "climatisation", name: "Climatisation", location: "" },
];

/** Encore proposés : un type déjà présent ne l'est plus, sinon on l'ajouterait deux fois. */
export const missingCommon = (present: readonly { kind: string }[]) =>
  COMMON_EQUIPMENT.filter((c) => !present.some((e) => e.kind === c.code));
