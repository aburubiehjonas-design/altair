import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChoixRestaurant, PASTILLES_MAX } from "@/components/ui/choix-restaurant";
import { groupBlocked } from "@/lib/services/marketing/google-posts-reglages";
import { lirePage } from "../lire-page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/referencement",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));

const est = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, name: `Restaurant ${i}` }));
const html = (n: number) =>
  renderToStaticMarkup(
    createElement(ChoixRestaurant, { page: "/referencement", establishments: est(n), selected: "e1" }),
  );

describe("choix du restaurant (C04-200)", () => {
  it("rien à choisir avec un seul restaurant", () => expect(html(1)).toBe(""));
  it("des pastilles pour deux ou trois restaurants, la bonne est annoncée", () => {
    expect(html(PASTILLES_MAX).match(/<a /g)).toHaveLength(PASTILLES_MAX);
    expect(html(2)).toMatch(/<a [^>]*aria-current="page"[^>]*>Restaurant 1</);
  });
  it("une liste déroulante au-delà", () => {
    expect(html(12)).not.toContain("<a ");
    expect(html(12).match(/<option/g)).toHaveLength(12);
    expect(html(12)).toMatch(/<option value="e1" selected/);
  });
});

describe("actualités Google bloquées (C04-201)", () => {
  const s = (name: string, text: string, ready = false) => ({ name, r: { ready, text } });
  it("une alerte par message, pas par restaurant", () => {
    expect(groupBlocked([s("A", "Non relié"), s("B", "Non relié")]).map((x) => x.who)).toEqual([
      "Tous les restaurants",
    ]);
    expect(
      groupBlocked([s("A", "Non relié"), s("B", "", true), s("C", "Non relié"), s("D", "Arrêt")]).map((x) => x.who),
    ).toEqual(["A, C", "D"]);
  });
  it("un seul restaurant : son nom n'est pas répété ; tout va bien : aucune alerte", () => {
    expect(groupBlocked([s("A", "Non relié")])[0]!.who).toBeNull();
    expect(groupBlocked([s("A", "", true)])).toEqual([]);
  });
});

it("texte agrandi au téléphone : rien ne s'écrit une lettre par ligne (C04-203)", () => {
  const page = (f: string) => lirePage(`src/app/(app)/${f}/page.tsx`);
  expect(page("xiaohongshu")).toMatch(/data-xhs-week[\s\S]*items-center text-nowrap/);
  expect(page("referencement")).toMatch(/<CircleAlert[^>]*>\s*<span className="min-w-0 flex-1">/);
  expect(page("marketing-aujourdhui/campagnes")).toMatch(/name="site"[\s\S]{0,120}<span className="min-w-0 flex-1">/);
});

it("réservations : « Modifier » suit les autres boutons sur la même ligne (C04-202)", () => {
  const form = readFileSync("src/app/(app)/reservations-google/booking-form.tsx", "utf8");
  expect(form).toMatch(/\{children\}\s*<button[^>]*aria-expanded=\{open\}/);
});
