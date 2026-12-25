import { expect, it } from "vitest";
import { adresseProche } from "@/lib/format/adresse-proche";

it.each([
  ["camille@gmial.com", "camille@gmail.com"],
  [" Camille@Gmail.co ", "camille@gmail.com"],
  ["camille@hotmal.fr", "camille@hotmail.fr"],
  ["camille@outllook.com", "camille@outlook.com"],
  ["camille@orange.ft", "camille@orange.fr"],
])("propose la messagerie voulue : %s", (saisie, voulu) => expect(adresseProche(saisie)).toBe(voulu));

it.each([
  "camille@gmail.com",
  "camille@ymail.com",
  "camille@gmx.fr",
  "camille@bistrot-fictif.fr",
  "camille",
  "a@b@gmial.com",
  "",
])("ne propose rien : « %s »", (saisie) => expect(adresseProche(saisie)).toBeNull());
