/** Script appliqué avant l'hydratation : thème clair unique (plus de mode sombre), menu latéral replié si l'utilisateur l'a choisi. */
export const themeInitScript = `try{document.documentElement.dataset.theme='light';localStorage.removeItem('altair-theme');if(localStorage.getItem('altair-nav')==='rail')document.documentElement.dataset.nav='rail'}catch(e){}`;

/** Safari d'avant iOS 16.2 (sans `color-mix`) : ses teintes de secours, que les autres appareils n'ont plus à télécharger. */
export const vieillesTeintesScript = `try{if(!CSS.supports('color','color-mix(in lab,red,red)')){var l=document.createElement('link');l.rel='stylesheet';l.href='/brand/teintes-anciennes.css?v=3';document.head.appendChild(l)}}catch(e){}`;
