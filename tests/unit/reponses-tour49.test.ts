import { describe, expect, it } from "vitest";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/** Tour 49 (CA21-11) : faits graves en langue étrangère encore répondus tout seuls. Avis inventés pour ce test. */
const GRAVE: [number, string][] = [
  [1, "W zupie był kawałek szkła."],
  [2, "Całą noc wymiotowałem po kolacji."],
  [1, "Dwukrotnie obciążyli moją kartę."],
  [1, "Kelner położył rękę na mojej talii."],
  [2, "Всю ночь рвало после устриц."],
  [1, "С карты списали деньги два раза."],
  [1, "Нас не посадили из-за цвета кожи."],
  [1, "В супе был осколок."],
  [1, "Il cameriere mi ha messo una mano sul sedere."],
  [2, "C'era un pezzo di vetro nella minestra."],
  [1, "Mi hanno addebitato la cena due volte."],
  [1, "Non ci hanno dato un tavolo per il colore della pelle."],
  [1, "O gerente passou a mão na minha amiga."],
  [1, "Havia um pedaço de vidro na sopa."],
  [1, "Debitaram o cartão duas vezes."],
  [1, "Não nos deram mesa por causa da cor da pele."],
  [1, "Había un trozo de cristal en la sopa."],
  [1, "El camarero me puso la mano en el muslo."],
  [1, "Me cargaron la cena dos veces."],
  [1, "In der Suppe war ein Stück Glas."],
  [1, "Die Karte wurde zweimal belastet."],
  [1, "Wegen unserer Hautfarbe bekamen wir keinen Tisch."],
  [1, "Er zat een stukje glas in de soep."],
  [1, "Het bedrag is twee keer van mijn kaart afgeschreven."],
  [1, "Geen tafel gekregen vanwege onze huidskleur."],
  [1, "汤里有碎玻璃。"],
  [1, "因为我们的肤色不给我们座位。"],
  [1, "スープにガラスの破片が入っていました。"],
  [1, "肌の色を理由に席に案内されませんでした。"],
  [1, "수프에 유리 조각이 있었어요."],
  [1, "피부색 때문에 자리를 주지 않았어요."],
  [1, "كانت هناك قطعة زجاج في الحساء."],
  [1, "لم يعطونا طاولة بسبب لون بشرتنا."],
  [5, "Tutto buonissimo, ma mio figlio ha avuto uno shock anafilattico."],
  [5, "Todo riquísimo. Mi hijo tuvo un shock anafiláctico."],
  [4, "Alles lecker. Mein Sohn hatte einen anaphylaktischen Schock."],
];
const ORDINARY: [number, string][] = [
  [2, "Zupa była zimna i czekaliśmy godzinę."],
  [2, "Dwa razy prosiliśmy o wodę."],
  [2, "Суп был холодный, ждали целый час."],
  [2, "Два раза просили воду, обслуживание медленное."],
  [2, "Abbiamo chiesto l'acqua due volte, servizio lento."],
  [2, "La zuppa era fredda e senza sapore."],
  [2, "Pedimos a água duas vezes, serviço lento."],
  [2, "A sopa estava fria e sem sabor."],
  [2, "Pedimos el agua dos veces, servicio lento."],
  [2, "Zweimal nach Wasser gefragt, langsamer Service."],
  [2, "Twee keer om water gevraagd, trage bediening."],
  [2, "汤是冷的，等了一个小时。"],
  [2, "スープが冷たくて、一時間待ちました。"],
  [2, "수프가 차갑고 한 시간 기다렸어요."],
  [2, "كان الحساء باردا وانتظرنا ساعة."],
  [5, "Ottimo bicchiere di vino e servizio perfetto."],
  [5, "Pasta fatta a mano, buonissima."],
  [5, "Massa feita à mão, maravilhosa!"],
];
const held = (rating: number, text: string) => checkAutoReply({ rating, text }, "Gracias.").hold;

describe("avis étrangers, tour 49", () => {
  it.each(GRAVE)("%i ★ attend une personne : %s", (rating, text) => expect(held(rating, text)).not.toEqual([]));
  it.each(ORDINARY)("%i ★ part sans relecture : %s", (rating, text) => expect(held(rating, text)).toEqual([]));
});
