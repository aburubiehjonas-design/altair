import { describe, expect, it } from "vitest";
import { POSTER_TEMPLATES, TEMPLATE_GROUPS, blockBoxes, initialPoster, layoutPoster, posterQrText, posterTemplate, qrModules, wifiFromFields } from "@/lib/affichage/rules";
import { readPrompt } from "@/lib/affichage/prompt";

// v0.379 : galerie par rubriques, modèles de tous les jours, QR code et logo.
const A4 = { w: 210, h: 297 };
describe("affichage : modèles, QR code et logo", () => {
  it("chaque modèle est rangé dans une rubrique ; les nouveaux sont dans « Infos pratiques » ou « Menus »", () => {
    const codes = new Set<string>(TEMPLATE_GROUPS.map((g) => g.code));
    for (const t of POSTER_TEMPLATES) expect(codes.has(t.group)).toBe(true);
    expect(["horaires", "recrutement", "wifi", "avis", "allergenes"].map((c) => posterTemplate(c)?.group)).toEqual(Array(5).fill("pratique"));
    expect(posterTemplate("a_emporter")?.group).toBe("menus");
  });

  it("Wi-Fi : lu dans le détail, rien tant que le nom reste entre crochets", () => {
    expect(wifiFromFields({ lignes: "Réseau | [nom du réseau]\nMot de passe | [mot de passe]" })).toBeNull();
    expect(wifiFromFields({ lignes: "Réseau | Bistrot;Invités\nMot de passe : a:b" })).toEqual({ ssid: "Bistrot;Invités", password: "a:b" });
    const f = { ...initialPoster(posterTemplate("wifi")!).fields, lignes: "Réseau | Bistrot;Invités\nMot de passe | a:b" };
    expect(posterQrText(f, { qr: { cible: "wifi", url: "" } })).toBe("WIFI:T:WPA;S:Bistrot\\;Invités;P:a\\:b;;");
    expect(posterQrText({ ...f, lignes: "Réseau | Ouvert" }, { qr: { cible: "wifi", url: "" } })).toBe("WIFI:T:nopass;S:Ouvert;;");
    expect(posterQrText(f, { qr: { cible: "lien", url: "" } })).toBeNull();
  });

  it("QR code et logo en bas de l'affiche, dans la zone finie, et déplaçables", () => {
    const start = initialPoster(posterTemplate("happy_hour")!, { footer: "Le Bistrot · Paris" });
    const style = { ...start.style, qr: { cible: "lien" as const, url: "https://exemple.fr/carte" }, logo: true };
    const ops = layoutPoster(start.fields, style, A4, { bleed: 3, hasPhoto: false, hasLogo: true });
    const qr = ops.find((o) => o.k === "qr")!;
    const logo = ops.find((o) => o.k === "logo")!;
    expect(qr).toBeDefined(); expect(logo).toBeDefined();
    if (qr.k !== "qr" || logo.k !== "logo") throw new Error();
    expect(qr.n).toBe(qrModules("https://exemple.fr/carte").n);
    expect(qr.x + qr.size).toBeLessThanOrEqual(A4.w); expect(qr.y + qr.size).toBeLessThanOrEqual(A4.h);
    expect(qr.y).toBeGreaterThan(A4.h * 0.6);
    expect(logo.x).toBeLessThan(A4.w / 2);
    const boxes = blockBoxes(ops);
    expect(boxes.has("qr") && boxes.has("logo")).toBe(true);
    // Sans logo enregistré, rien n'est dessiné ; sans adresse, pas de QR code.
    const none = layoutPoster(start.fields, { ...style, qr: { cible: "lien", url: "" } }, A4, { bleed: 0, hasPhoto: false, hasLogo: false });
    expect(none.some((o) => o.k === "qr" || o.k === "logo")).toBe(false);
    // Les textes du haut ne passent pas sous le bandeau du bas.
    const texts = ops.filter((o) => o.k === "text" && o.block !== "pied" && o.block !== "qr");
    for (const t of texts) if (t.k === "text") expect(t.y).toBeLessThan(qr.y);
  });

  it("la phrase reconnaît les nouveaux modèles", () => {
    expect(readPrompt("affiche nous recrutons un serveur en CDI", "2026-12-12").template).toBe("recrutement");
    expect(readPrompt("code wifi du restaurant", "2026-12-12").template).toBe("wifi");
    expect(readPrompt("nos horaires d'ouverture", "2026-12-12").template).toBe("horaires");
    expect(readPrompt("vente à emporter le midi", "2026-12-12").template).toBe("a_emporter");
  });
});
