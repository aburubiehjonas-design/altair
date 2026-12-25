import { EstablishmentSelect } from "./establishment-select";

/**
 * Choix de l'établissement, affiché seulement s'il y en a plusieurs ; il s'applique dès qu'on le change (H-05).
 * Partagé par tous les modules (rangé avec les composants communs depuis la v0.620, audit d'architecture ARC-09).
 */
export function EstablishmentPicker({
  action,
  establishments,
  selected,
  keep,
}: {
  action: string;
  establishments: { id: string; name: string }[];
  selected: string;
  /** Réglages de la page à garder en changeant d'établissement (ex. le mois affiché). */
  keep?: Record<string, string>;
}) {
  if (establishments.length < 2) return null;
  // `key` : un lien vers un autre restaurant sur la même page change aussi la liste (audit 360°, C11-085).
  return (
    <EstablishmentSelect
      key={selected}
      action={action}
      establishments={establishments}
      selected={selected}
      keep={keep}
    />
  );
}
