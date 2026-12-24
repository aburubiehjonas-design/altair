/**
 * « Très grands textes » (audit 360°, chantier 11) : sous 19,9 rem de large, l'écran est étroit par rapport au texte (un téléphone
 * de 320 px au réglage normal fait 20 rem) et les pages passent sur une colonne (globals.css, `data-grand-texte`).
 * Une règle @media ne suffisait pas : elle compte avec la police du navigateur et ignore la racine fixée en pixels pour suivre
 * « Taille du texte » de l'iPhone (layout.tsx). Joué dans le <head>, avant l'affichage, puis à chaque changement de taille.
 */
export const GRAND_TEXTE_REM = 19.9;

/**
 * À placer après le réglage de la taille de base. Au premier passage, la largeur de l'écran borne une fenêtre pas encore mise à l'échelle ;
 * la taille posée est lue directement (avec « Réduire les animations », la taille calculée arrive une image trop tard) ;
 * ensuite `clientWidth`, car `innerWidth` gonfle sur téléphone dès qu'un élément dépasse et la marque sautait.
 */
export const grandTexteScript = `(function(){try{var d=document.documentElement,f=function(w){d.toggleAttribute("data-grand-texte",w<${GRAND_TEXTE_REM}*parseFloat(d.style.fontSize||getComputedStyle(d).fontSize))},g=function(){f(d.clientWidth)};f(Math.min(innerWidth,screen.width));document.addEventListener("DOMContentLoaded",g);addEventListener("resize",g)}catch(e){}})();`;
