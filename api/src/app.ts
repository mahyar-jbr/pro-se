// The Pro Se API runs behind the Lambda Function URL, which sets CORS.
// The local entry point can register scripted routes.
import { Hono } from "hono";
import { createAi, type ModelCheck } from "../../ai/src/index.ts";
import type { Speak } from "../../ai/src/voice.ts";
import { createGuest } from "../../db/guest.ts";
import type { AiModule, HealthRes } from "../contract.ts";
import { registerAiCheck } from "./ai-check.ts";
import { registerCaseRoutes } from "./case-routes.ts";
import { registerEvidenceRoutes, type EvidenceDeps } from "./evidence-routes.ts";
import { createGuestRpc } from "./guest-data-api.ts";
import { registerHearingRoutes } from "./hearing-routes.ts";
import { registerScoreRoutes } from "./score-routes.ts";
import { registerSpeechRoutes } from "./speech-routes.ts";
import type { CaseStorage } from "./case-storage.ts";
import { registerPack } from "./pack-routes.ts";
import type { PackStorage } from "./pack-storage.ts";
import { registerRetention } from "./retention.ts";
import { createRequestAccess } from "./user-auth.ts";

/** What the app needs from its environment; tests pass their own. */
export type AppEnv = {
  /** The Gen 3 backend's URL (AMPLIFY_BACKEND_URL). */
  backendUrl?: string;
  /** The backend's publishable key. Public by design: the browser has it too. */
  publishableKey?: string;
  /**
   * The server-only write proof (D77). Every write goes through a database function that
   * takes it as `p_proof`; never log it or put it in a response.
   */
  writeProof?: string;
  /** Server-only secret shared with the nightly Lambda. */
  purgeSecret?: string;
  /** AWS Region of the Gen 3 backend for the SigV4 service-role requests. */
  awsRegion?: string;
  version: string;
  fetch?: typeof fetch;
};

/** Check the database through the Data API, allowing time for the backend to wake. */
async function checkBackend(env: AppEnv): Promise<HealthRes["db"]> {
  if (!env.backendUrl || !env.publishableKey) return "down";
  try {
    const res = await (env.fetch ?? fetch)(`${env.backendUrl.replace(/\/$/, "")}/rest/rpc/database_health`, {
      headers: { apikey: env.publishableKey, accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok && await res.json() === true ? "ok" : "down";
  } catch {
    return "down";
  }
}

/**
 * Create the Hono app, optionally registering routes supplied by the local server. POST /speech
 * exists only when `speak` is given (Polly in AWS; tests pass a fake), and POST /ai-check only when
 * `checkAi` is.
 */
export function createApp(env: AppEnv, registerLocalRoutes?: (app: Hono) => void,
  ai: Pick<AiModule, "openRound" | "turn" | "score"> = createAi(), speak?: Speak, evidence?: EvidenceDeps, caseStorage?: CaseStorage, packStorage?: PackStorage,
  checkAi?: () => Promise<ModelCheck>) {
  const app = new Hono();

  if (registerLocalRoutes) registerLocalRoutes(app);
  else {
    const access = createRequestAccess(env);
    registerCaseRoutes(app, env, access, evidence?.storage);
    registerPack(app, env, access, packStorage, caseStorage);
    registerRetention(app, env, access, caseStorage);
    registerEvidenceRoutes(app, env, access, evidence);
    registerHearingRoutes(app, env, access, ai);
    registerScoreRoutes(app, env, access, ai.score);
    if (speak) registerSpeechRoutes(app, env, access, speak);
    if (checkAi) registerAiCheck(app, env, checkAi);
    const guestRpc = createGuestRpc(env);
    app.post("/guest", async (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(await createGuest(guestRpc));
    });

    app.get("/health", async (c) => {
      const db = await checkBackend(env);
      const body: HealthRes = { ok: db === "ok", version: env.version, db };
      c.header("Cache-Control", "no-store");
      return c.json(body, db === "ok" ? 200 : 503);
    });
  }

  app.notFound((c) => c.json({ error: { code: "not_found", message: "That page doesn't exist." } }, 404));
  app.onError((_err, c) =>
    c.json({ error: { code: "server_error", message: "Something went wrong on our side. Try again in a minute." } }, 500),
  );
  return app;
}

/** The app's settings from the Lambda's (or the shell's) environment variables. */
export function envFromProcess(): AppEnv {
  return {
    backendUrl: process.env.AMPLIFY_BACKEND_URL,
    publishableKey: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
    writeProof: process.env.WRITE_PROOF,
    purgeSecret: process.env.PURGE_SECRET,
    awsRegion: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION,
    // The bundle's own commit first; the stack's APP_VERSION is set only by `sam deploy`.
    version: process.env.BUILD_VERSION || process.env.APP_VERSION || "dev",
  };
}
