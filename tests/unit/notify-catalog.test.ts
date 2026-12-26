import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  TOPIC_GROUPS,
  CHANNEL_CODES,
  categoryOf,
  defaultEnabled,
  normalizePhone,
  renderFor,
  renderTemplate,
  resolveEnabled,
  unknownVars,
  DEFAULT_TEMPLATES,
} from "@/lib/notify/catalog";
import { mockSmsProvider, activeSmsProvider, smsSegments } from "@/lib/notify/sms";

describe("catalogue du centre de notifications", () => {
  it("chaque sujet règle les 4 canaux ; codes et anciens kinds sont uniques", () => {
    const codes = CATEGORIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    const kinds = CATEGORIES.flatMap((c) => c.kinds);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const c of CATEGORIES) expect(Object.keys(c.channels).sort()).toEqual([...CHANNEL_CODES].sort());
  });

  it("chaque sujet est rangé dans un seul groupe des réglages (C16-133)", () => {
    expect(TOPIC_GROUPS.flatMap((g) => g.codes).sort()).toEqual(CATEGORIES.map((c) => c.code).sort());
  });

  it("qui reçoit une alerte par son droit voit le réglage pour la couper (C16-174)", () => {
    let checked = 0;
    for (const file of globSync("src/lib/services/**/*.ts")) {
      const text = readFileSync(file, "utf8");
      const topics = new Set([...text.matchAll(/category: "([a-z_]+)"/g)].map((m) => m[1]!));
      // Plusieurs sujets dans un même fichier : on ne sait pas lequel va avec quel droit.
      const topic = topics.size === 1 ? CATEGORIES.find((c) => topics.has(c.code)) : undefined;
      if (!topic?.needs) continue;
      const rights = [...text.matchAll(/membersWith\(\s*\w+,\s*[\w.]+,\s*"([a-z.]+)"/g)].map((m) => m[1]!);
      for (const right of rights) expect(topic.needs, `${file} : ${topic.code}`).toContain(right);
      checked += rights.length;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("range les anciens kinds des modules dans leur sujet ; un kind inconnu reste visible dans la cloche", () => {
    expect(categoryOf("reservation_en_ligne").code).toBe("reservations");
    expect(categoryOf("avis_alerte").code).toBe("avis");
    expect(categoryOf("feedback_commentaire").code).toBe("entraide");
    expect(categoryOf("feedback_livree").code).toBe("idees");
    expect(categoryOf("automatisation").code).toBe("automatisations");
    expect(categoryOf("inconnu_xyz").code).toBe("systeme");
    expect(resolveEnabled("inconnu_xyz", "in_app", false)).toBe(true);
  });

  it("préférences : « toujours » l'emporte, « réglé ailleurs » ne passe jamais par le centre, sinon choix ou défaut", () => {
    expect(resolveEnabled("systeme", "in_app", false)).toBe(true);
    expect(resolveEnabled("rapports", "email", true)).toBe(false);
    expect(resolveEnabled("planning", "email", undefined)).toBe(true);
    expect(resolveEnabled("planning", "email", false)).toBe(false);
    expect(defaultEnabled("planning", "sms")).toBe(false);
    expect(resolveEnabled("idees", "sms", true)).toBe(false);
  });

  it("modèles : variables remplacées, inconnues effacées, longueurs bornées par canal", () => {
    expect(renderTemplate("Bonjour {{prenom}}, {{ titre }} {{absente}}!", { prenom: "Léa", titre: "Planning" })).toBe(
      "Bonjour Léa, Planning !",
    );
    expect(unknownVars("{{prenom}} {{lien}} {{mot_de_passe}} {{}}")).toEqual(["mot_de_passe", ""]);
    const sms = renderFor("sms", { subject: "", body: "x".repeat(400) }, {});
    expect(sms.body.length).toBe(320);
    expect(sms.body.endsWith("…")).toBe(true);
    const mail = renderFor("email", DEFAULT_TEMPLATES.email, {
      prenom: "Léa",
      titre: "T",
      message: "",
      lien: "https://a/b",
      expediteur: "Resto",
    });
    expect(mail.subject).toBe("T");
    expect(mail.body).toBe("Bonjour Léa,\n\nT\n\nhttps://a/b\n\nResto");
  });

  it("numéros : format français ou international, refus du reste", () => {
    expect(normalizePhone("06 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("+33 6.12.34.56.78")).toBe("+33612345678");
    expect(normalizePhone("0041 79 123 45 67")).toBe("+41791234567");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("06 12 34 56 7a")).toBeNull();
  });

  it("SMS : seul le prestataire simulé existe, il n'envoie rien", async () => {
    expect(activeSmsProvider()).toBe(mockSmsProvider);
    expect(mockSmsProvider.real).toBe(false);
    expect(await mockSmsProvider.send("+33612345678", "x")).toEqual({
      status: "simule",
      providerRef: null,
      error: null,
    });
    expect(smsSegments("x".repeat(160))).toBe(1);
    expect(smsSegments("x".repeat(161))).toBe(2);
  });
});
