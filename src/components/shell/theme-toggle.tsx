/** Script appliqué avant l'hydratation : thème clair unique (plus de mode sombre), menu latéral replié si l'utilisateur l'a choisi. */
export const themeInitScript = `try{document.documentElement.dataset.theme='light';localStorage.removeItem('altair-theme');if(localStorage.getItem('altair-nav')==='rail')document.documentElement.dataset.nav='rail'}catch(e){}`;
