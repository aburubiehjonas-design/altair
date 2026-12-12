/**
 * Code d'appairage contenu dans un QR code (v0.343) : le lien « …/tablette?code=K7PM-4QXT » affiché dans ALTAIR, ou le code
 * seul. Renvoie le code au format affiché (K7PM-4QXT), ou null si ce n'est pas un code ALTAIR. Règle pure.
 */
export function codeFromQr(text: string): string | null {
  const raw = text.trim();
  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      if (u.pathname !== "/tablette") return null;
      candidate = u.searchParams.get("code") ?? "";
    } catch {
      return null;
    }
  }
  const c = candidate.toUpperCase().replace(/[^A-Z0-9]/g, "");
  // Alphabet des codes ALTAIR : sans 0, O, 1, I ni L.
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/.test(c)) return null;
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
