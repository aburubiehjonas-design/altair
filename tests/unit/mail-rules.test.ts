import { describe, expect, it } from "vitest";
import { listHeaders } from "@/lib/mail/messages";

describe("en-têtes de désabonnement", () => {
  it("lien en un clic et adresse de repli", () => {
    expect(listHeaders("https://altair.example/api/desabonnement?jeton=abc", "resto@example.com")).toEqual({
      "List-Unsubscribe":
        "<https://altair.example/api/desabonnement?jeton=abc>, <mailto:resto@example.com?subject=D%C3%A9sabonnement>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
});
