import { showToast } from "@/components/ui/toast";

/**
 * Où remettre le curseur après une erreur : le premier champ signalé, sinon le secret à retaper. Un numéro de sécurité
 * sociale resté vide n'est pas à retaper : la page sautait dessus, loin de l'erreur (C02-173). `typed` : les secrets
 * remplis avant d'être vidés.
 */
export function firstToFix(
  secrets: readonly HTMLInputElement[],
  typed: readonly HTMLInputElement[],
  invalid: Iterable<HTMLElement>,
): HTMLElement | null {
  const [wrong] = invalid;
  return wrong ?? typed[0] ?? secrets.find((el) => el.required) ?? null;
}

/** Après une erreur, les secrets une fois vidés : dit lesquels sont à retaper et place le curseur (C02-173). */
export function guideRetry(
  form: HTMLElement,
  secrets: readonly HTMLInputElement[],
  typed: readonly HTMLInputElement[],
  button: HTMLElement | null,
) {
  // Un numéro de sécurité sociale ou un IBAN vidé loin de l'erreur passait inaperçu : la fiche partait sans lui.
  const names = typed
    .filter((el) => el.type !== "password")
    .flatMap((el) => el.labels?.[0]?.textContent?.replace("*", "").trim() || []);
  if (names.length) showToast(`Par sécurité, à retaper avant d'enregistrer : ${names.join(", ")}.`, "erreur");
  // Le curseur déjà posé ailleurs entre-temps n'est pas déplacé.
  if (document.activeElement === document.body || document.activeElement === button)
    firstToFix(secrets, typed, form.querySelectorAll<HTMLElement>('[aria-invalid="true"]'))?.focus();
}
