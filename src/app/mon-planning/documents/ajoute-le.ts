const PARIS = { timeZone: "Europe/Paris" } as const;

/**
 * Date d'ajout d'un document. Tant que le salarié peut le retirer, l'heure aussi : deux arrêts envoyés le même jour portaient
 * le même titre et la même date, sans dire lequel partait (tour 144).
 */
export function addedOn(f: { createdAt: Date; canWithdraw: boolean }): string {
  const day = f.createdAt.toLocaleDateString("fr-FR", PARIS);
  if (!f.canWithdraw) return day;
  return `${day} à ${f.createdAt.toLocaleTimeString("fr-FR", { ...PARIS, hour: "2-digit", minute: "2-digit" })}`;
}
