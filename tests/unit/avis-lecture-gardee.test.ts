import { describe, expect, it } from "vitest";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/** C10-147 : la lecture d'un avis est gardée d'une page à l'autre. Avis inventés pour ce test. */
describe("lecture gardée d'un avis", () => {
  const avis = { rating: 5, text: "Très bon, mais ils ont servi de la bière à mon fils de 15 ans." };

  it("rend le même verdict à la deuxième lecture, sans qu'un appelant puisse le modifier", () => {
    const premier = checkAutoReply(avis, "");
    expect(premier.topics.length).toBeGreaterThan(0);
    premier.topics.length = 0;
    premier.hold.length = 0;
    const second = checkAutoReply(avis, "");
    expect(second.topics.length).toBeGreaterThan(0);
    expect(second.hold.length).toBeGreaterThan(0);
  });

  it("relit dès que la note, le texte ou la traduction change", () => {
    const calme = { rating: 5, text: "Zeer lekker gegeten" };
    expect(checkAutoReply(calme, "").topics).toEqual([]);
    expect(checkAutoReply({ ...calme, translation: "Un rat dans la salle" }, "").topics).not.toEqual([]);
    expect(checkAutoReply({ ...calme, text: avis.text }, "").topics).not.toEqual([]);
    expect(checkAutoReply({ rating: 1, text: "Très bon zorglub" }, "")).not.toEqual(
      checkAutoReply({ rating: 5, text: "Très bon zorglub" }, ""),
    );
  });

  it("contrôle toujours la réponse elle-même", () => {
    const simple = { rating: 5, text: "Très bon repas" };
    expect(checkAutoReply(simple, "Merci pour votre avis").hold).toEqual([]);
    expect(checkAutoReply(simple, "Merci @[Prénom]").hold).not.toEqual([]);
    expect(checkAutoReply(simple, "Merci pour vos 3 étoiles").wrongRatings).toEqual([3]);
  });
});
