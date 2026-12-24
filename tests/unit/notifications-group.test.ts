import { describe, expect, it } from "vitest";
import { groupNotifications } from "@/lib/notifications/group";

const n = (title: string, min: number, read = true, href: string | null = "/profil") => ({
  id: `${title}-${min}`,
  title,
  href,
  createdAt: new Date(Date.UTC(2026, 11, 21, 12, min)),
  readAt: read ? new Date() : null,
});

describe("groupNotifications", () => {
  it("regroupe les notifications identiques à la suite, garde la plus récente et compte", () => {
    const g = groupNotifications([n("Connexion", 50, false), n("Connexion", 40), n("Connexion", 30), n("HACCP", 20)]);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ count: 3, unread: true });
    expect(g[0]!.first.createdAt.getUTCMinutes()).toBe(50);
    expect(g[0]!.oldestAt.getUTCMinutes()).toBe(30);
    expect(g[1]).toMatchObject({ count: 1, unread: false });
  });
  it("regroupe aussi quand une autre notification s'intercale le même jour (tour 6), sans changer l'ordre", () => {
    const g = groupNotifications([n("A", 5), n("B", 4, false), n("A", 3, false), n("B", 2), n("A", 1)]);
    expect(g.map((x) => [x.first.title, x.count, x.unread])).toEqual([
      ["A", 3, true],
      ["B", 2, true],
    ]);
    expect(g[0]!.oldestAt.getUTCMinutes()).toBe(1);
  });
  it("ne regroupe ni des liens différents, ni deux jours différents (heure de Paris)", () => {
    expect(groupNotifications([n("A", 3, true, "/x"), n("A", 2, true, "/y")])).toHaveLength(2);
    const day = (d: number, h: number) => ({
      id: `${d}-${h}`,
      title: "A",
      href: null,
      createdAt: new Date(Date.UTC(2026, 11, d, h)),
      readAt: null,
    });
    // 21/12 23 h UTC = 22/12 0 h à Paris ; 21/12 22 h 30 UTC = 21/12 23 h 30 à Paris.
    expect(
      groupNotifications([day(21, 23), { ...day(21, 22), createdAt: new Date(Date.UTC(2026, 11, 21, 22, 30)) }]),
    ).toHaveLength(2);
  });
  it("ne cache pas un texte différent sous « × 2 », mais ignore l'heure écrite dedans", () => {
    const a = (body: string, min: number) => ({ ...n("2 équipements hors plage", min), body });
    expect(groupNotifications([a("Frigo 3 : 9 °C", 9), a("Frigo 1 : 8 °C", 5), a("Frigo 1 : 8 °C", 4)])).toHaveLength(
      2,
    );
    expect(
      groupNotifications([a("Connexion à 01:35 depuis 1.2.3.4", 9), a("Connexion à 01:36 depuis 1.2.3.4", 5)]),
    ).toHaveLength(1);
    expect(
      groupNotifications([a("Connexion à 01:35 depuis 1.2.3.4", 9), a("Connexion à 01:36 depuis 9.9.9.9", 5)]),
    ).toHaveLength(2);
  });
  it("liste vide", () => {
    expect(groupNotifications([])).toEqual([]);
  });
});
