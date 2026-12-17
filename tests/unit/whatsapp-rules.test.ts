import { describe, expect, it } from "vitest";
import { announcement, waChatUrl, waNumber, waShareUrl } from "@/lib/whatsapp/rules";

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
    expect(announcement({ text: " Soirée jazz ", bookingUrl: "https://altair.paris/reserver/x" })).toBe(
      "Soirée jazz\n\nRéserver : https://altair.paris/reserver/x",
    );
    expect(announcement({ text: "Soirée", bookingUrl: null })).toBe("Soirée");
  });
});
