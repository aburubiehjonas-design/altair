/**
 * Zoom CSS de l'application sur ordinateur (v0.359, « Rendre l'application plus compacte sur PC ») : la page est réduite
 * à 85-90 % selon la largeur de l'écran (globals.css). Les coordonnées de la souris (clientX/Y) et getBoundingClientRect
 * sont à l'échelle de l'écran, alors que les tailles CSS (style.left, translate, canvas.clientWidth) sont avant zoom :
 * on divise par ce facteur pour passer de l'un à l'autre. 1 partout ailleurs (téléphone, tablette, navigateur ancien).
 */
export function pageZoom(el?: Element | null): number {
  if (typeof window === "undefined") return 1;
  const target = (el ?? document.documentElement) as Element & { currentCSSZoom?: number };
  const z =
    typeof target.currentCSSZoom === "number"
      ? target.currentCSSZoom
      : parseFloat(getComputedStyle(document.documentElement).zoom || "1");
  return Number.isFinite(z) && z > 0 ? z : 1;
}
