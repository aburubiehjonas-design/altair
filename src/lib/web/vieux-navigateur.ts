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
