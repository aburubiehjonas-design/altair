import { afterEach, beforeEach, expect, it, vi } from "vitest";

const lecture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/account/signup", () => ({ signupAvailability: lecture }));

import { lireOuSecours } from "@/lib/site/sans-base";
import { resetSiteSignupCache, siteSignupOpen } from "@/lib/site/signup";

beforeEach(() => {
  resetSiteSignupCache();
  lecture.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it("site public : base coupée, les pages s'affichent avec l'inscription ouverte (tour 24)", async () => {
  lecture.mockRejectedValue(new Error("ECONNREFUSED"));
  await expect(siteSignupOpen(0)).resolves.toBe(true);
});

it("site public : base coupée, la dernière réponse connue sert encore", async () => {
  lecture.mockResolvedValueOnce({ open: false }).mockRejectedValue(new Error("ECONNREFUSED"));
  await expect(siteSignupOpen(0)).resolves.toBe(false);
  await expect(siteSignupOpen(60_000)).resolves.toBe(false);
  expect(lecture).toHaveBeenCalledTimes(2);
});

it("site public : une base qui ne répond jamais ne retient pas la page", async () => {
  await expect(lireOuSecours("essai", () => new Promise<string>(() => {}), "secours", 20)).resolves.toBe("secours");
});
