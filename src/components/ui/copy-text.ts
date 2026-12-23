import { showToast } from "./toast";

/** Copie un texte et le dit toujours : « Copié. », ou quoi faire quand l'appareil refuse. Rend vrai si la copie est faite. */
export async function copyText(text: string, done: string | null = "Copié."): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    if (done) showToast(done);
    return true;
  } catch {
    showToast("Copie refusée par l'appareil : sélectionnez le texte à la main.", "erreur");
    return false;
  }
}
