/**
 * Format de date préparé à son premier usage, puis gardé (audit 360°, chantier 10, C10-105).
 * Créer un `Intl.DateTimeFormat` coûte de 10 à 50 ms sur un téléphone. Écrit tel quel au niveau du fichier, il était créé à
 * l'ouverture de chaque page qui importe le fichier, même quand la page ne s'en sert pas. Un test l'impose dans `src/lib`.
 */
export function formatDiffere(locale: string, options: Intl.DateTimeFormatOptions) {
  let format: Intl.DateTimeFormat | undefined;
  const pret = () => (format ??= new Intl.DateTimeFormat(locale, options));
  return {
    format: (date?: Date | number) => pret().format(date),
    formatToParts: (date?: Date | number) => pret().formatToParts(date),
  };
}
