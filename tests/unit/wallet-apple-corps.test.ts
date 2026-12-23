// Tour 9 Marketing : un corps JSON valide mais qui n'est pas un objet (« null ») ne doit pas donner une erreur 500.
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/wallet/apple/ws/v1/devices/[device]/registrations/[passType]/[serial]/route";

const params = Promise.resolve({ device: "abc", passType: "pass.x", serial: "abc" });
const post = (body: string) =>
  POST(new Request("http://localhost/x", { method: "POST", body, headers: { "content-type": "application/json" } }), {
    params,
  });

describe("Apple Wallet : enregistrement d'un appareil", () => {
  it("refuse en 400 un corps illisible ou qui n'est pas un objet", async () => {
    for (const body of ["", "{", "null", "3", '"x"']) expect((await post(body)).status).toBe(400);
  });
});
