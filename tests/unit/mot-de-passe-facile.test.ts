import { expect, it } from "vitest";
import { isTooCommon } from "@/lib/auth/mot-de-passe-facile";

// Audit 360°, chantier 18, tour 9 (C18-052, contre-audit CA18-04).
it.each([
  "P@ssw0rd2026!",
  "p@$$w0rd1234",
  "M0tD3P@sse26",
  "4dm1n1str4teur",
  "@zertyuiop12",
  "adminadmin12",
  "admin-Admin-2026",
  "azertyqwerty",
  "AzertyBonjour1",
  "Bienvenue-20262026".replace("20262026", "123456789"),
  "111222333444",
  "112233445566",
  "123456654321",
  "010203040506",
  "1q2w3e4r5t6y",
  "a1b2c3d4e5f6",
  "aaabbbcccddd",
  "Jetaime-2026!",
  "aqwzsxedcrfv",
  "zaqxswcdevfr",
  "1qaz2wsx3edc",
  "Aqwzsxedc-2026",
  "parisparis75",
  "Marseille-2026",
])("refusé : %s", (pw) => expect(isTooCommon(pw)).toBe(true));

it.each([
  "tigre-lampe-soleil",
  "camion lune fourchette",
  "Brasserie2026",
  "soleil75-paris",
  "Bonjour-Restaurant-26",
  "MotDePasseTest-1234",
  "3 chats sur 1 toit",
  "h7Rk2pVx9qLm",
  "Lyon-cerise-tabouret",
  "restauration-verte",
  "poutre-sardine-gravier",
  "830517264920",
])("accepté : %s", (pw) => expect(isTooCommon(pw)).toBe(false));
