/**
 * Texte trop long pour sa place : coupé entre deux éléments d'une liste, sinon entre deux mots, avec « … ». Coupé net, « Frigo 12 :
 * 15,2 °C » devenait « Frigo 12 : 1 », une température fausse.
 */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 2);
  const item = head.lastIndexOf(" · ");
  const at = item > max / 2 ? item : head.lastIndexOf(" ");
  return `${head.slice(0, at > 0 ? at : head.length).replace(/[\s·,;:]+$/, "")} …`;
}
