/**
 * « Répondre aux anciens avis » : ce que le bouton et sa question annoncent (appli MARKETING, tour 35). L'aperçu ne compte que
 * les avis les plus récents, l'envoi reprend tous les anciens : au-delà de l'aperçu, la question le dit avant un envoi public.
 */
import { pluriel } from "@/lib/format/pluriel";

const fr = (n: number) => n.toLocaleString("fr-FR");

export function oldReviewsAsk(p: { ready: number; held: number; examined: number; total: number }) {
  const others = p.total - p.examined;
  const held =
    p.held === 0 ? "" : p.held === 1 ? " L'avis à relire attendra." : ` Les ${fr(p.held)} avis à relire attendront.`;
  if (others <= 0)
    return {
      show: p.ready > 0,
      submit: p.ready > 1 ? `Publier les ${fr(p.ready)} réponses prêtes` : "Publier la réponse prête",
      confirm: `Publier sur Google ${pluriel(fr(p.ready), "réponse")} ?${held}`,
    };
  return {
    show: true,
    submit: "Publier toutes les réponses prêtes",
    confirm:
      `Répondre sur Google aux ${fr(p.total)} anciens avis ? L'aperçu porte sur les ${fr(p.examined)} plus récents : ` +
      `${pluriel(fr(p.ready), "réponse prête")}. ` +
      (others > 1
        ? `Les réponses prêtes des ${fr(others)} autres avis partiront aussi, sans aperçu.`
        : "La réponse à l'autre avis partira aussi si elle est prête, sans aperçu.") +
      " Les avis à relire attendront.",
  };
}
