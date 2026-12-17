/**
 * Lit le corps d'une requête en s'arrêtant dès qu'il dépasse `maxBytes` (audit sécurité S-17) : l'en-tête
 * Content-Length est facultatif et peut mentir (envoi « chunked »), il ne suffit donc pas à limiter la taille.
 * Renvoie null si le corps est trop gros.
 */
export async function readLimitedText(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
