import { describe, expect, it } from "vitest";
import { waitingFirst } from "@/lib/auth/members-order";

const d = new Date("2026-12-24T10:00:00Z");
const m = (
  id: string,
  x: Partial<{ role: string; lastLoginAt: Date | null; inviteUntil: Date | null; hidden: boolean }> = {},
) => ({
  id,
  role: "viewer",
  lastLoginAt: d as Date | null,
  inviteUntil: null as Date | null,
  hidden: false,
  ...x,
});

describe("Ordre de la liste des membres (C07-068)", () => {
  it("propriétaire, invitations en attente, puis les autres dans leur ordre", () => {
    const list = [
      m("owner", { role: "owner" }),
      m("anna"),
      m("ailleurs", { lastLoginAt: null, inviteUntil: d, hidden: true }),
      m("bob"),
      m("zoe", { lastLoginAt: null, inviteUntil: d }),
    ];
    expect(waitingFirst(list).map((x) => x.id)).toEqual(["owner", "zoe", "anna", "ailleurs", "bob"]);
  });
});
