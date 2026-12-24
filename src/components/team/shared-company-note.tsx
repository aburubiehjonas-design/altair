/** Mentions, signature et tampon valent pour toute la société : expliqué à qui n'en gère qu'une partie (C13-022). */
export function SharedCompanyNote() {
  return (
    <p className="rounded-btn border border-border bg-surface-2 px-3 py-2 text-sm text-muted" data-shared-company>
      Ces informations servent à tous les établissements de la société : seul un responsable de tous ces établissements
      peut les changer.
    </p>
  );
}
