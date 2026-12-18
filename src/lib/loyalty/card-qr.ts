/**
 * Numéro de carte de fidélité lu dans un QR code (audit Marketing MK-09, v0.584) : le lien « …/carte/K7QDM2XP9A » de la
 * carte, ou le numéro seul (tirets permis). Rend le numéro sans tiret, ou null si ce n'est pas une carte ALTAIR. Règle pure.
 */
export function cardCodeFromQr(text: string): string | null {
  const raw = text.trim();
  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const m = /^\/carte\/([A-Za-z0-9-]{8,16})\/?$/.exec(new URL(raw).pathname);
      if (!m) return null;
      candidate = m[1]!;
    } catch {
      return null;
    }
  }
  const c = candidate.toUpperCase().replace(/-/g, "");
  return /^[A-HJ-NP-Z2-9]{8,12}$/.test(c) ? c : null;
}
