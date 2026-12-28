import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NOTIFICATION_ICON } from "@/components/notifications/icons";
import { lisible } from "@/lib/notifications/group";
import { CATEGORIES } from "@/lib/notify/catalog";

const LIST = readFileSync("src/components/notifications/list.tsx", "utf8");

it("chaque sujet du catalogue a son dessin dans la liste, et aucun dessin ne reste sans sujet (C16-257)", () => {
  expect(Object.keys(NOTIFICATION_ICON).sort()).toEqual(CATEGORIES.map((c) => c.code).sort());
});

it("une alerte urgente ou de sécurité se lit en entier (C16-256), sans lien aussi (C16-360)", () => {
  expect(LIST).toContain('urgent || category === "securite" || !href ? "" : "line-clamp-6"');
});

it("titre et texte : « : » ne commence jamais une ligne au téléphone (C16-255)", () => {
  expect(lisible("Nouvelle connexion à votre compte : Chrome")).toBe("Nouvelle connexion à votre compte\u00a0: Chrome");
  expect(lisible("Appelez le 01 02 03 04 05, puis 12 34")).toBe(
    "Appelez le 01\u00a002\u00a003\u00a004\u00a005, puis 12 34",
  );
  for (const part of ["title", "body"]) expect(LIST).toContain(`{lisible(n.${part})}`);
});
