import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { tokenDigest } from "../../db/guest.ts";
import type { AppEnv } from "./app.ts";
import { createUserRpc, type HearingRpcName } from "./data-api.ts";
import { createServiceRpc } from "./guest-data-api.ts";
import { openHearing, takeHearingTurn, type HearingAI, type HearingStore } from "./hearing.ts";
import { guestRoundIpKey } from "./rate-limits.ts";
import type { createRequestAccess } from "./user-auth.ts";

const maxRequestBytes = 32 * 1024;
const tooLarge = { error: { code: "too_large", message: "The hearing request is too large." } } as const;
const noStore = createMiddleware(async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

/** Route each identity through its own established database transport. */
export function registerHearingRoutes(app: Hono, env: AppEnv, access: ReturnType<typeof createRequestAccess>, ai: HearingAI) {
  const userRpc = createUserRpc(env);
  const guestRpc = createServiceRpc(env);
  const limit = bodyLimit({ maxSize: maxRequestBytes, onError: (c) => c.json(tooLarge, 413) });

  for (const path of ["/rounds", "/turn"] as const) {
    app.post(path, noStore, limit, async (c) => {
      const identity = await access(c.req.raw.headers);
      if (!identity) return c.json({ error: { code: "unauthorized", message: "Sign in or open the sample case." } }, 401);
      if (identity.kind === "signed-in" && !env.writeProof) {
        return c.json({ error: { code: "forbidden", message: "Could not authorize the hearing save." } }, 403);
      }
      let ipKey: string | undefined;
      if (path === "/rounds" && identity.kind === "guest") {
        // The Hono Lambda adapter supplies requestContext from the Function URL event.
        const bindings = c.env as { requestContext?: { http?: { sourceIp?: unknown } } } | undefined;
        ipKey = guestRoundIpKey(bindings?.requestContext?.http?.sourceIp, env.writeProof);
        if (!ipKey) {
          return c.json({ error: { code: "server_error", message: "Could not start the guest round. Try again in a minute." } }, 503);
        }
      }
      let body: unknown;
      try {
        const bytes = await c.req.arrayBuffer();
        if (bytes.byteLength > maxRequestBytes) return c.json(tooLarge, 413);
        body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } catch {
        body = undefined;
      }
      const rpc = <T>(name: HearingRpcName | "read_case_snapshot", args: object, write = false): Promise<T> =>
        identity.kind === "guest"
          ? guestRpc(name, { ...args, token_digest: tokenDigest(identity.token) })
          : userRpc(name, identity.jwt, write ? { ...args, p_proof: env.writeProof } : args);

      const store: HearingStore = {
        readCase: (caseId) => rpc("read_case_snapshot", { case_id: caseId }),
        open: ({ caseId, mode }, step) => rpc("start_hearing_round", {
          case_id: caseId, mode, step, ...(ipKey ? { guest_ip_key: ipKey } : {}),
        }, true),
        readTurn: ({ roundId, clientTurnId }) => rpc("hearing_turn_context", { round_id: roundId, client_turn_id: clientTurnId }),
        save: ({ roundId, clientTurnId, text, spokenMs }, expectedSeq, step) => rpc("save_hearing_turn", {
          round_id: roundId, client_turn_id: clientTurnId, expected_seq: expectedSeq, user_text: text, spoken_ms: spokenMs, step,
        }, true),
      };
      const result = path === "/rounds"
        ? await openHearing(store, ai, body)
        : await takeHearingTurn(store, ai, body);
      return c.json(result.body, result.status);
    });
  }
}
