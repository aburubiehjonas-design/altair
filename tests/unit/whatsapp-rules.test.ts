import { describe, expect, it } from "vitest";
import { FIRST_NAME, announcement, bodyVariables, capLeft, mapTemplate, paramsFor, preview, templatePayload, usableTemplate, waChatUrl, waNumber, waShareUrl } from "@/lib/whatsapp/rules";
import { classifyWaError, listTemplates, sendTemplate, type WaFetcher } from "@/lib/whatsapp/cloud";

describe("numéros WhatsApp", () => {
  it("met les numéros français au format international", () => {
    expect(waNumber("06 12 34 56 78")).toBe("33612345678");
    expect(waNumber("+33 6 12 34 56 78")).toBe("33612345678");
    expect(waNumber("0033612345678")).toBe("33612345678");
    expect(waNumber("+44 7700 900123")).toBe("447700900123");
  });
  it("refuse ce qui n'est pas un numéro", () => {
    expect(waNumber("")).toBeNull();
    expect(waNumber("123")).toBeNull();
    expect(waNumber("abc0612345678")).toBeNull();
  });
  it("liens gratuits wa.me", () => {
    expect(waChatUrl("33612345678")).toBe("https://wa.me/33612345678");
    expect(waShareUrl("Soirée jazz & menu")).toBe("https://wa.me/?text=Soir%C3%A9e%20jazz%20%26%20menu");
    expect(announcement({ text: " Soirée jazz ", bookingUrl: "https://altair.paris/reserver/x" })).toBe("Soirée jazz\n\nRéserver : https://altair.paris/reserver/x");
    expect(announcement({ text: "Soirée", bookingUrl: null })).toBe("Soirée");
  });
});

describe("modèles Meta", () => {
  const raw = { name: "soiree", language: "fr", status: "APPROVED", category: "MARKETING", components: [{ type: "HEADER", format: "TEXT", text: "Hello" }, { type: "BODY", text: "Bonjour {{1}}, {{2}} ce {{2}} soir !" }] };
  it("lit le corps et ses variables dans l'ordre", () => {
    const t = mapTemplate(raw)!;
    expect(t.variables).toEqual(["1", "2"]);
    expect(t.format).toBe("positional");
    expect(usableTemplate(t)).toBe(true);
    expect(usableTemplate({ ...t, status: "PENDING" })).toBe(false);
    expect(usableTemplate({ ...t, category: "AUTHENTICATION" })).toBe(false);
    expect(bodyVariables("{{prenom}} et {{ offre }}")).toEqual(["prenom", "offre"]);
    expect(mapTemplate({ name: "x", language: "fr", components: [] })).toBeNull();
  });
  it("remplace le prénom et construit la requête officielle", () => {
    const t = mapTemplate(raw)!;
    expect(paramsFor([FIRST_NAME, "Jazz"], "Marie")).toEqual(["Marie", "Jazz"]);
    expect(preview(t, [FIRST_NAME, "jazz"], "Marie")).toBe("Bonjour Marie, jazz ce jazz soir !");
    expect(templatePayload({ to: "33612345678", template: "soiree", language: "fr", format: "positional", variables: ["1", "2"], params: ["Marie", "Jazz"] })).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "33612345678", type: "template",
      template: { name: "soiree", language: { code: "fr" }, components: [{ type: "body", parameters: [{ type: "text", text: "Marie" }, { type: "text", text: "Jazz" }] }] },
    });
    const named = templatePayload({ to: "1", template: "n", language: "fr", format: "named", variables: ["prenom"], params: ["Marie"] });
    expect(named.template.components![0]!.parameters[0]).toEqual({ type: "text", parameter_name: "prenom", text: "Marie" });
    expect(capLeft(500, 520)).toBe(0);
    expect(capLeft(500, 120)).toBe(380);
  });
});

describe("API Cloud (transport simulé)", () => {
  it("liste les modèles et envoie un message", async () => {
    const calls: string[] = [];
    const f: WaFetcher = async (url, init) => {
      calls.push(`${init.method} ${url}`);
      if (url.includes("/message_templates")) return { status: 200, text: async () => JSON.stringify({ data: [{ name: "soiree", language: "fr", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Hi {{1}}" }] }] }) };
      return { status: 200, text: async () => JSON.stringify({ messages: [{ id: "wamid.1" }] }) };
    };
    expect((await listTemplates("tok", "123456", f)).map((t) => t.name)).toEqual(["soiree"]);
    expect(await sendTemplate("tok", "987654", { to: "1" }, f)).toBe("wamid.1");
    expect(calls[0]).toContain("https://graph.facebook.com/v23.0/123456/message_templates");
    expect(calls[1]).toBe("POST https://graph.facebook.com/v23.0/987654/messages");
    await expect(listTemplates("tok", "abc", f)).rejects.toThrow(/invalide/);
  });
  it("traduit les erreurs de Meta", () => {
    expect(classifyWaError(401, "{}").message).toMatch(/Jeton/);
    expect(classifyWaError(400, JSON.stringify({ error: { code: 131030 } })).message).toMatch(/liste/);
    expect(classifyWaError(429, "{}").retryable).toBe(true);
  });
});
