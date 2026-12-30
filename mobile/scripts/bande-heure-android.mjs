/**
 * Bande de l'heure sur Android 15 et plus (C11-200, tour 162) : le système n'accepte plus de couleur pour cette bande, il
 * montre le fond de la fenêtre. Le gabarit Capacitor suit le mode sombre du téléphone : la bande devenait presque noire,
 * avec l'heure écrite en noir. ALTAIR est toujours clair : thème clair, fond du gris de l'en-tête.
 */
export function bandeClaire(styles, gris) {
  if (styles.includes("android:windowBackground")) return styles;
  const avant = '<style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">';
  if (!styles.includes(avant)) throw new Error("styles.xml inattendu : thème AppTheme.NoActionBar introuvable");
  return styles.replace(
    avant,
    `<style name="AppTheme.NoActionBar" parent="Theme.AppCompat.Light.NoActionBar">\n        <item name="android:windowBackground">${gris}</item>`,
  );
}
