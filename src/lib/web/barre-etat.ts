import { FRAME_COLOR } from "@/lib/pwa/module-apps";

/**
 * Haut de l'écran dans les applications des stores (demande de Jonas, 29/12/2026). Sur iPhone, l'application place déjà la page
 * SOUS l'heure et la batterie, mais iOS annonce encore une encoche : la place était gardée deux fois, d'où un grand vide
 * au-dessus de l'en-tête. On mesure au lieu de deviner : page plus courte que l'écran = place déjà gardée, `--encoche-haut` vaut
 * 0. Page qui va jusqu'en haut (icône installée, Safari) = l'encoche annoncée par iOS reste comptée.
 * La bande de l'heure prend aussi le gris de l'en-tête : l'application la peignait encore en beige (ancien design).
 * Joué dans le <head>, avant l'affichage ; remesuré quand l'écran tourne.
 */
export const barreEtatScript = `(function(){try{var d=document.documentElement;if(!/Android/.test(navigator.userAgent)){var m=function(){var a=Math.min(screen.width,screen.height),b=Math.max(screen.width,screen.height),l=innerWidth,h=innerHeight,p=h>=l;if(!l||!h)return;var L=p?a:b,H=p?b:a;if(H-h*(l>L?L/l:1)>=15)d.style.setProperty("--encoche-haut","0px");else d.style.removeProperty("--encoche-haut")};m();addEventListener("resize",m)}var c=window.Capacitor,s=c&&c.Plugins&&c.Plugins.StatusBar;if(s&&s.setBackgroundColor){var r=s.setBackgroundColor({color:"${FRAME_COLOR}"});if(r&&r.catch)r.catch(function(){})}}catch(e){}})();`;
