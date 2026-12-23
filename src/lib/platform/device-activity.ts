/** « Actif maintenant », « Actif il y a 12 min », « Actif il y a 3 h ». L'activité est notée au plus toutes les 5 minutes. */
export function activityLabel(lastSeenAt: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - lastSeenAt.getTime()) / 60_000);
  if (minutes <= 5) return "Actif maintenant";
  if (minutes < 60) return `Actif il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `Actif il y a ${hours} h` : `Actif il y a ${Math.floor(hours / 24)} jours`;
}
