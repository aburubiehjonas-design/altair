import { describe, expect, it } from "vitest";
import { groupNotifications } from "@/lib/notifications/group";

const n = (title: string, min: number, read = true, href: string | null = "/profil") => ({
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
  it("ne regroupe ni des titres séparés par une autre notification, ni des liens différents", () => {
    expect(groupNotifications([n("A", 3), n("B", 2), n("A", 1)])).toHaveLength(3);
    expect(groupNotifications([n("A", 3, true, "/x"), n("A", 2, true, "/y")])).toHaveLength(2);
  });
  it("liste vide", () => {
    expect(groupNotifications([])).toEqual([]);
  });
});
