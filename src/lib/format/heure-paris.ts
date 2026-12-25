/** Heure de Paris d'un instant, écrite « 19 h 05 ». Sans dépendance : utilisable dans un écran de l'appareil. */
export const heureParis = (at: number) =>
  new Date(at)
    .toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })
    .replace(":", " h ");
