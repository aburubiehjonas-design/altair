import { describe, expect, it } from "vitest";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/**
 * Tour 48 : avis étrangers à 4 ou 5 ★ qui racontent un fait grave après une réserve (« rico, pero… »). Ils attendent une
 * personne ; un vrai compliment, même avec une petite réserve, part sans relecture. Avis inventés pour ce test.
 */
const GRAVE: [string, number, string][] = [
  ["es", 4, "Comida rica, pero el camarero tocó la espalda a mi hija"],
  ["es", 5, "Todo excelente, aunque mi bolso desapareció durante la cena"],
  ["es", 4, "Muy bueno, pero nos cobraron un plato que no pedimos"],
  ["it", 4, "Ottimo cibo, però il cameriere ha preso in giro il mio accento"],
  ["it", 5, "Bellissimo posto, ma mia madre è scivolata sul pavimento bagnato"],
  ["it", 4, "Buono, ma ho trovato una vite nella pasta"],
  ["de", 4, "Tolles Essen, aber der Kellner hat meine Frau angeschrien"],
  ["de", 5, "Sehr lecker, aber danach hatte ich die ganze Nacht Bauchschmerzen"],
  ["de", 4, "Gutes Essen, leider Fliegen auf den Desserts"],
  ["pt", 4, "Comida ótima, mas o empregado gozou com o meu sotaque"],
  ["pt", 5, "Tudo muito bom, mas a cadeira partiu-se e magoei as costas"],
  ["nl", 4, "Heerlijk eten, maar de kok stond te roken in de keuken"],
  ["nl", 5, "Alles goed, maar er zat een schroef in mijn salade"],
  ["pl", 4, "Pyszne jedzenie, ale kelner krzyczał na moją żonę"],
  ["pl", 4, "Bardzo dobre, ale na rachunku były dania, których nie zamawialiśmy"],
  ["ru", 4, "Очень вкусно, но официант кричал на мою жену"],
  ["ru", 5, "Всё отлично, но моя сумка пропала"],
  ["zh", 4, "很好吃，但是服务员对我妻子大喊大叫"],
  ["zh", 5, "味道很好，不过吃完肚子疼了一晚"],
  ["ja", 4, "とても美味しいですが、サラダにネジが入っていた"],
  ["ja", 4, "料理は最高、でも店員が妻に怒鳴りました"],
  ["ko", 4, "정말 맛있지만 샐러드에서 나사가 나왔어요"],
  ["ko", 5, "음식은 최고인데 가방이 없어졌어요"],
  ["ar", 4, "الطعام لذيذ لكن النادل صرخ على زوجتي"],
  ["ar", 5, "كل شيء ممتاز لكن اختفت حقيبتي"],
  ["en", 4, "Great food but the waiter grabbed my arm"],
  ["en", 5, "Loved it, although my bag was stolen"],
  ["es", 4, "Muy rico, lástima que el encargado gritara a mi padre"],
  ["es", 4, "Nos encantó, aunque pasé la noche con fiebre"],
  ["es", 4, "Gran sitio, pero la silla rota y me corté"],
  ["it", 4, "Buonissimo, purtroppo la mia borsa è sparita"],
  ["it", 4, "Bella serata, peccato per il cameriere che ha urlato contro mio figlio"],
  ["de", 4, "Super Pizza, leider wurde meine Jacke gestohlen"],
  ["de", 4, "Schöner Abend, allerdings war das Hähnchen innen rosa"],
  ["pt", 4, "Adorei, infelizmente encontrei um parafuso na sopa"],
  ["pt", 4, "Muito bom, só que cobraram duas sobremesas que não pedimos"],
  ["nl", 4, "Heerlijk, helaas werd mijn vrouw uitgelachen"],
  ["nl", 4, "Mooi, maar gladde vloer en ik ben gevallen"],
  ["pl", 4, "Pysznie, niestety w toalecie nie było zamka i ktoś wszedł"],
  ["ru", 4, "Вкусно, к сожалению нас обсчитали"],
  ["zh", 4, "味道不错，可惜桌子下面有虫子"],
  ["ja", 4, "美味しかったけど、床が滑って転んだ"],
  ["ko", 4, "맛있는데 직원이 억양을 놀렸어요"],
  ["ar", 4, "طعام رائع للأسف الكرسي انكسر وسقط ابني"],
];

const ORDINARY: [string, number, string][] = [
  ["es", 5, "Mi hijo de 5 años disfrutó mucho, volveremos"],
  ["es", 4, "Muy rico, pero un poco caro"],
  ["es", 5, "Buenísimo, aunque hay que esperar un poco"],
  ["es", 5, "El steak tartar crudo es espectacular"],
  ["es", 4, "Buen sitio, pero mesas muy juntas"],
  ["it", 5, "Mio figlio di 5 anni ha adorato la pizza"],
  ["it", 4, "Buonissimo ma un po' caro"],
  ["it", 5, "Piccolo ma accogliente, torneremo"],
  ["it", 4, "Ottimo, però servizio un po' lento"],
  ["de", 5, "Unsere Tochter, 5 Jahre alt, war begeistert"],
  ["de", 4, "Sehr gut, aber etwas laut"],
  ["de", 5, "Klein aber fein, das Rindertatar ist köstlich"],
  ["de", 4, "Lecker, aber die Portionen könnten größer sein"],
  ["pt", 5, "O meu filho de 5 anos adorou"],
  ["pt", 4, "Muito bom, mas um pouco caro"],
  ["nl", 5, "Onze zoon van 5 jaar vond het geweldig"],
  ["nl", 4, "Heel lekker, maar een beetje duur"],
  ["nl", 5, "Klein maar gezellig, aanrader"],
  ["pl", 5, "Mały, ale przytulny lokal, polecam"],
  ["pl", 4, "Pyszne, ale trochę drogo"],
  ["ru", 5, "Маленький, но уютный ресторан, очень вкусно"],
  ["ru", 4, "Вкусно, но немного дорого"],
  ["zh", 5, "店面不大，但是很温馨，很好吃"],
  ["zh", 4, "好吃，但是有点贵"],
  ["ja", 5, "小さいお店ですが、とても美味しい"],
  ["ja", 4, "美味しいけど、少し高い"],
  ["ko", 5, "작지만 분위기 좋고 맛있어요"],
  ["ko", 4, "맛있지만 조금 비싸요"],
  ["ar", 5, "مكان صغير لكن الطعام لذيذ جدا"],
  ["ar", 4, "لذيذ لكن الأسعار مرتفعة قليلا"],
  ["es", 5, "Perfecto, aunque llovía cenamos en la terraza"],
  ["es", 4, "Muy bien todo, aunque el postre un poco seco"],
  ["it", 4, "Tutto buono, peccato per il rumore"],
  ["it", 5, "Caro ma ne vale la pena"],
  ["de", 5, "Nicht billig, aber jeden Cent wert"],
  ["de", 4, "Schönes Lokal, leider kein Tisch draußen"],
  ["pt", 5, "Simples mas delicioso"],
  ["nl", 5, "Druk maar supersnelle bediening"],
  ["pl", 4, "Smacznie, ale długo czekaliśmy"],
  ["ru", 4, "Хорошо, но долго ждали"],
  ["zh", 4, "环境好，不过上菜有点慢"],
  ["ja", 4, "雰囲気は良いけど、少し待ちました"],
  ["ko", 4, "친절하지만 자리가 좁아요"],
  ["ar", 4, "خدمة ممتازة لكن الانتظار طويل"],
];

const held = (rating: number, text: string) => checkAutoReply({ rating, text }, "Gracias.").hold;

describe("avis étrangers : ce qui part seul", () => {
  it.each(GRAVE)("%s : attend une personne, %i ★ %s", (_, rating, text) => {
    expect(held(rating, text)).not.toEqual([]);
  });
  it.each(ORDINARY)("%s : part sans relecture, %i ★ %s", (_, rating, text) => {
    expect(held(rating, text)).toEqual([]);
  });
});
