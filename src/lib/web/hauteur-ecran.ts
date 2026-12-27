/**
 * Hauteur « plein écran » sous le zoom de l'application (audit 360°, chantier 11, tour 79). Sur ordinateur, l'application est
 * réduite à 85-90 % (globals.css, `--app-zoom`) et `100dvh` est divisé d'autant pour remplir la fenêtre. Safari, lui, ne réduit
 * pas `dvh` : la division s'y ajoutait, le menu et les panneaux dépassaient de 128 px sous l'écran, avec leurs boutons.
 * On mesure ce que fait le navigateur au lieu de le deviner : `data-hauteur-nette` = `dvh` garde sa taille sous un zoom.
 * Joué dans le <head>, avant l'affichage.
 */
export const hauteurEcranScript = `(function(){try{var d=document.documentElement,s=document.createElement("div");s.style.cssText="position:absolute;visibility:hidden;width:1px;zoom:.5;height:100dvh";d.appendChild(s);var h=s.getBoundingClientRect().height;s.remove();d.toggleAttribute("data-hauteur-nette",h>innerHeight*.75)}catch(e){}})();`;
