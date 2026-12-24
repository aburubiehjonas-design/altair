/**
 * Lots ou codes-barres d'un rappel. C01-104 : au-delà de 12 lots, la liste finissait par « … » : impossible de savoir si le
 * lot en réserve était concerné. Les suivants s'ouvrent d'un toucher.
 */
export function AllCodes({ codes, max }: { codes: readonly string[]; max: number }) {
  const rest = codes.slice(max);
  return (
    <>
      {codes.slice(0, max).join(", ")}
      {rest.length > 0 && (
        <details data-recall-codes>
          <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-2">
            {rest.length === 1 ? "Voir le dernier" : `Voir les ${rest.length} autres`}
          </summary>
          <span className="block break-words">{rest.join(", ")}</span>
        </details>
      )}
    </>
  );
}
