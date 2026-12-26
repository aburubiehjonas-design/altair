const WAITS_MS = [200, 1000, 3000, 0];

/**
 * Écrit « envoyé » après un e-mail ou une notification déjà partis. La base peut refuser à cet instant : l'écriture est
 * réessayée sur place, jamais l'envoi, et l'erreur ne remonte pas (elle passerait pour un refus du destinataire).
 */
export async function noteApresEnvoi(what: string, write: () => Promise<unknown>): Promise<void> {
  for (const wait of WAITS_MS) {
    try {
      await write();
      return;
    } catch (e) {
      console.error(`[${what}] envoi non noté`, e);
      if (wait) await new Promise((r) => setTimeout(r, wait));
    }
  }
}
