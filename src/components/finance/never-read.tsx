import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";

/** Factures ou opérations inconnues faute de Pennylane (C19-092) : jamais « 0 € » ni « toutes payées ». */
export function NeverReadAlert({
  names,
  all,
  what,
  canConnect,
}: {
  names: string[];
  /** Aucun des établissements affichés n'a été lu. */
  all: boolean;
  /** Ce qui manque, au pluriel : « les factures », « les opérations ». */
  what: string;
  canConnect: boolean;
}) {
  if (!names.length) return null;
  return (
    <div className="mb-4" data-never-read={all ? "all" : "some"}>
      <Alert
        tone="info"
        title={
          all
            ? `Donnée manquante : ${what} viennent de Pennylane, pas encore lu par ALTAIR.`
            : `${names.join(", ")} : Pennylane pas encore lu, ${what} ne sont pas comptées ici.`
        }
      >
        {canConnect && (
          <LienIci href="/banque/pennylane" className="font-medium text-accent hover:underline">
            Relier Pennylane
          </LienIci>
        )}
      </Alert>
    </div>
  );
}
