/**
 * Question avant d'archiver un produit ou une préparation encore utilisé dans des fiches en service (audit de l'appli
 * Commande, tour 47) ; `null` si aucune fiche ne l'utilise et qu'il n'en reste pas en stock (`stock`, tour 50), ni sur une commande en cours (`orders`, tour 138). Les fiches le gardent : rien n'est cassé, mais il faut le savoir.
 */
export function archiveWarning(
  name: string,
  usedIn: readonly string[],
  preparation = false,
  stock: string | null = null,
  orders: string | null = null,
): string | null {
  const stockLeft = stock
    ? ` Il en reste ${stock} : ce stock ne comptera plus dans la valeur du stock ni dans les prochains inventaires.`
    : "";
  const left = `${stockLeft}${orders ? ` ${orders}` : ""}`;
  if (!usedIn.length) return left ? `Archiver « ${name} » ?${left}` : null;
  const n = usedIn.length;
  const shown = usedIn
    .slice(0, 3)
    .map((x) => `« ${x} »`)
    .join(", ");
  const more = n > 3 ? ` et ${n - 3} autre${n > 4 ? "s" : ""}` : "";
  const after = preparation
    ? "Elles la gardent, mais elle ne sera plus proposée dans une nouvelle fiche."
    : "Elles le gardent à son dernier prix, mais il ne sera plus proposé à la commande. Pensez à le remplacer dans ces fiches.";
  return `Archiver « ${name} » ? ${preparation ? "Utilisée" : "Utilisé"} dans ${n} fiche${n > 1 ? "s" : ""} technique${n > 1 ? "s" : ""} : ${shown}${more}. ${n > 1 ? after : after.replace("Elles le gardent", "Elle le garde").replace("Elles la gardent", "Elle la garde").replace("ces fiches", "cette fiche")}${left}`;
}
