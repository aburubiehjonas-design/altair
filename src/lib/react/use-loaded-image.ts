/** Charge une image dans le navigateur (aperçus d'affiches, Studio, réseaux sociaux). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}
