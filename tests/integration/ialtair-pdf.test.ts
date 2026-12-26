/** Une réponse d'IA.LTAIR en PDF, pour les applications où la page ne s'imprime pas (chantier 15, tour 54). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { demander, lireConversation } from "@/lib/services/steering/ialtair-conversations";
import { reponsePdf } from "@/lib/services/steering/ialtair-pdf";
import { makeTenant, resetTestDatabase } from "./helpers";

const view = viewOf({ modulePacks: PACKS.map((p) => p.code) });
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let conversation: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pdf A");
  B = await makeTenant("Pdf B");
  ({ conversationId: conversation } = await demander(
    A.ctx,
    { question: "combien font 12 000 € HT avec 10 % de TVA" },
    { view, isDemo: false },
  ));
  await demander(
    A.ctx,
    { question: "quel est mon chiffre d'affaires hier", conversationId: conversation },
    { view, isDemo: false },
  );
}, 60_000);
afterAll(() => pool.end());

describe("réponse en PDF", () => {
  it("chaque réponse a son document, titré par sa question", async () => {
    const { messages } = await lireConversation(A.ctx, conversation, view);
    const reponses = messages.filter((m) => m.auteur === "ialtair");
    expect(reponses).toHaveLength(2);
    const titres = await Promise.all(
      reponses.map(async (m) => {
        const f = await reponsePdf(A.ctx, { conversation, reponse: m.id }, view, "Pdf A");
        expect(f!.fileName).toMatch(/^IA\.LTAIR \d\d-\d\d-\d{4}\.pdf$/);
        return (await PDFDocument.load(f!.bytes)).getTitle();
      }),
    );
    expect(titres).toEqual(["Combien font 12 000 € HT avec 10 % de TVA", "Quel est mon chiffre d'affaires hier"]);
  });
  it("une question n'est pas une réponse", async () => {
    const { messages } = await lireConversation(A.ctx, conversation, view);
    expect(await reponsePdf(A.ctx, { conversation, reponse: messages[0]!.id }, view, "Pdf A")).toBeNull();
  });
  it("jamais la conversation d'une autre personne", async () => {
    const { messages } = await lireConversation(A.ctx, conversation, view);
    await expect(reponsePdf(B.ctx, { conversation, reponse: messages[1]!.id }, view, "Pdf B")).rejects.toThrow(
      "Conversation introuvable",
    );
  });
});
