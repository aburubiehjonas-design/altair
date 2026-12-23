import { followTranslation } from "@/lib/web/page-traduite";
import { completeForms } from "@/lib/web/vieux-navigateur";

/** Lancé par Next avant l'affichage interactif de chaque page. */
completeForms(HTMLFormElement.prototype);
followTranslation(window);
