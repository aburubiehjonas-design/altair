import { describe, expect, it } from "vitest";
import type { GoogleFetcher } from "@/lib/google/business";
import {
  createBookingLink,
  listBookingLinks,
  mapBookingLink,
  planBookingLink,
  updateBookingLink,
} from "@/lib/google/place-actions";

const LOC = "accounts/1/locations/42";
const ours = "https://altair.paris/reserver/abc/bouton/google";
const link = (o: Partial<Record<string, unknown>>) => ({
  name: "locations/42/placeActionLinks/7",
  uri: ours,
  placeActionType: "DINING_RESERVATION",
  providerType: "MERCHANT",
  isEditable: true,
  ...o,
});

describe("liens « Réserver une table » de la fiche Google", () => {
  it("garde seulement les liens de réservation de table", () => {
    expect(mapBookingLink(link({}))).toMatchObject({ provider: "restaurant", editable: true });
    expect(mapBookingLink(link({ providerType: "AGGREGATOR_3P" }))!.provider).toBe("plateforme");
    expect(mapBookingLink(link({ placeActionType: "FOOD_ORDERING" }))).toBeNull();
    expect(mapBookingLink(link({ uri: "http://x" }))).toBeNull();
  });
  it("décide : rien, modifier ou créer", () => {
    const m = (o: Partial<Record<string, unknown>>) => mapBookingLink(link(o))!;
    expect(planBookingLink([m({ isPreferred: true })], ours, null).kind).toBe("ok");
    expect(planBookingLink([m({ isPreferred: false })], ours, null).kind).toBe("update");
    // Lien ALTAIR désactivé : le bouton n'est pas affiché, il faut le remettre, pas répondre « déjà posé ».
    expect(planBookingLink([m({ isPreferred: true, isDisabled: true })], ours, null).kind).toBe("update");
    expect(planBookingLink([m({ isPreferred: true, isDisabled: true, isEditable: false })], ours, null).kind).toBe(
      "locked",
    );
    expect(planBookingLink([m({ uri: "https://old.example/r" })], ours, "locations/42/placeActionLinks/7").kind).toBe(
      "update",
    );
    expect(
      planBookingLink(
        [
          m({
            uri: "https://www.thefork.fr/r",
            providerType: "AGGREGATOR_3P",
            name: "locations/42/placeActionLinks/9",
          }),
        ],
        ours,
        null,
      ).kind,
    ).toBe("create");
  });
  it("appelle les adresses officielles de Place Actions", async () => {
    const calls: { m: string; url: string; body?: string }[] = [];
    const f: GoogleFetcher = async (url, init) => {
      calls.push({ m: init.method, url, body: init.body });
      const body =
        init.method === "GET" ? { placeActionLinks: [link({ isPreferred: true })] } : link({ isPreferred: true });
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    };
    expect((await listBookingLinks("t", LOC, f)).length).toBe(1);
    await createBookingLink("t", LOC, ours, f);
    await updateBookingLink("t", "locations/42/placeActionLinks/7", ours, f);
    expect(calls[0]!.url).toBe(
      "https://mybusinessplaceactions.googleapis.com/v1/locations/42/placeActionLinks?pageSize=100&filter=placeActionType%3DDINING_RESERVATION",
    );
    expect(calls[1]).toMatchObject({
      m: "POST",
      url: "https://mybusinessplaceactions.googleapis.com/v1/locations/42/placeActionLinks",
    });
    expect(JSON.parse(calls[1]!.body!)).toEqual({
      uri: ours,
      placeActionType: "DINING_RESERVATION",
      isPreferred: true,
    });
    expect(calls[2]).toMatchObject({
      m: "PATCH",
      url: "https://mybusinessplaceactions.googleapis.com/v1/locations/42/placeActionLinks/7?updateMask=uri,isPreferred,isDisabled",
    });
  });
  it("explique l'API non activée", async () => {
    const f: GoogleFetcher = async () => ({
      status: 403,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }),
    });
    await expect(listBookingLinks("t", LOC, f)).rejects.toThrow(/Place Actions API/);
  });
});
