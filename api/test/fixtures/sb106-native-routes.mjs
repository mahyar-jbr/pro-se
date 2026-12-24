/** One signed-in person on the real Hono routes, over native PostgreSQL roles and, unless given another, the AI that needs no model. */
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createApp } from "../../src/app.ts";

const origin = "https://sb106-fixture.example.test";

export async function signedInRoutes({ rpc, subject, proof, ai }) {
  const keys = await generateKeyPair("ES256");
  const jwks = { keys: [{ ...await exportJWK(keys.publicKey), kid: "fixture" }] };
  const token = await new SignJWT({ sub: subject }).setProtectedHeader({ alg: "ES256", kid: "fixture" })
    .setIssuer(origin).setAudience(origin).setExpirationTime("5 minutes").sign(keys.privateKey);
  const transport = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, origin);
    if (url.pathname === "/auth/jwks") return Response.json(jwks);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + token);
    // Arguments go by name, as the Data API passes them.
    const args = Object.entries(JSON.parse(init.body));
    const names = args.map(([name], index) => `${name} => $${index + 1}`).join(", ");
    const values = args.map(([, value]) => value && typeof value === "object" ? JSON.stringify(value) : value);
    return Response.json(await rpc("authenticated", `select public.${url.pathname.split("/").at(-1)}(${names}) as result`, values, subject));
  };
  let packBytes;
  const env = { backendUrl: origin, publishableKey: "local-fixture", writeProof: proof, version: "fixture", fetch: transport };
  const app = createApp(env, undefined, ai, undefined, undefined, { clearGuestPacks: async () => undefined }, {
    put: async (_key, bytes) => { packBytes = bytes; },
    sign: async () => ({ url: "https://example.test/signed-pack", expiresAt: "2099-12-21T00:00:00.000Z" }),
  });
  const send = async (method, path, body, status = 200) => {
    const response = await app.request(path, { method, headers: { authorization: "Bearer " + token }, body: body && JSON.stringify(body) });
    assert.equal(response.status, status, `${method} ${path}`);
    return response.json();
  };
  const packText = async (caseId) => {
    await send("GET", `/pack/${caseId}`);
    const loading = getDocument({ data: packBytes, verbosity: 0 });
    try {
      const doc = await loading.promise;
      const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await doc.getPage(i + 1)).getTextContent()));
      return pages.flatMap(({ items }) => items.map((item) => item.str)).join(" ").replace(/\s+/g, " ");
    } finally {
      await loading.destroy();
    }
  };
  return { send, packText };
}
