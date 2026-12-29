/**
 * Appareils restés sous iOS 15 (iPad Air 2, iPad mini 4, iPhone 7 : Apple ne les met plus à jour). Leur Safari ne connaît
 * pas `form.requestSubmit()`, utilisé par les filtres, les fenêtres de confirmation et les formulaires qui s'envoient seuls.
 * La syntaxe, elle, est traduite à la construction (`browserslist` de `package.json`).
 */
export function completeForms(proto: { requestSubmit?: unknown }): void {
  if (typeof proto.requestSubmit === "function") return;
  proto.requestSubmit = function (this: HTMLFormElement, submitter?: HTMLElement | null) {
    if (submitter) {
      submitter.click();
      return;
    }
    // Un vrai bouton d'envoi : la vérification des champs et l'événement « submit » ont lieu, contrairement à submit().
    const b = this.ownerDocument.createElement("button");
    b.type = "submit";
    b.hidden = true;
    this.append(b);
    b.click();
    b.remove();
  };
}

/**
 * Navigateur trop vieux pour la mise en page (C11-201) : une tablette Android dont le composant « Android System WebView »
 * n'a jamais été mis à jour, ou un iPhone d'avant iOS 15.4, ignorait toute la feuille de style (`@layer`). La page
 * s'affichait en noir sur gris, sans un mot. On dit quoi mettre à jour. Écrit en JavaScript ancien, joué dans le <head> :
 * le reste du JavaScript d'ALTAIR peut ne pas se lancer sur ces appareils. Posé avant <body>, hors de ce que React gère.
 */
export const vieuxNavigateurScript = `(function(){try{if(window.CSSLayerBlockRule)return;var d=document,u=navigator.userAgent,a=/Android/.test(u),i=/iPhone|iPad|iPod/.test(u)||(/Macintosh/.test(u)&&navigator.maxTouchPoints>1),p=function(){var b=d.createElement("div");b.setAttribute("role","alert");b.setAttribute("data-vieux-navigateur","");b.style.cssText="margin:12px;padding:16px;border:2px solid #8a5200;border-radius:12px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif";var t=d.createElement("strong");t.textContent="Cet appareil doit être mis à jour pour afficher ALTAIR.";b.appendChild(t);b.appendChild(d.createElement("br"));b.appendChild(d.createTextNode(a?"Ouvrez le Play Store, cherchez «\u00a0Android System WebView\u00a0», puis «\u00a0Google Chrome\u00a0», et touchez «\u00a0Mettre à jour\u00a0» sur les deux. Fermez ALTAIR et rouvrez-le.":i?"Ouvrez Réglages, Général, puis Mise à jour logicielle. Il faut iOS 15.4 ou plus récent.":"Mettez à jour votre navigateur (Chrome, Edge, Firefox ou Safari), puis rouvrez cette page."));d.documentElement.insertBefore(b,d.body)};if(d.body)p();else d.addEventListener("DOMContentLoaded",p)}catch(e){}})();`;
