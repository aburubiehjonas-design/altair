import { expect, it } from "vitest";
import { oldDevice } from "@/lib/pwa/appareil-ancien";

const android = (v: number) =>
  `Mozilla/5.0 (Linux; Android 9; SM-G950F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${v}.0.0.0 Mobile Safari/537.36 AltairApp/planning`;
const ios = (v: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 AltairApp/planning`;

it("Android 9 à jour et iPhone 8 (iOS 16.7) : rien à dire ; trop anciens : quoi mettre à jour", () => {
  expect(oldDevice(android(138))).toBeNull();
  expect(oldDevice(android(99))).toBeNull();
  expect(oldDevice(android(98))).toBe("android");
  expect(oldDevice(ios("16_7_10"))).toBeNull();
  expect(oldDevice(ios("15_4"))).toBeNull();
  expect(oldDevice(ios("15_3_1"))).toBe("ios");
  expect(oldDevice(ios("18_10"))).toBeNull();
  expect(oldDevice("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/80.0.1.2 Safari/537.36")).toBe(
    "navigateur",
  );
  expect(oldDevice("Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/130.0")).toBeNull();
  expect(oldDevice(null)).toBeNull();
});
