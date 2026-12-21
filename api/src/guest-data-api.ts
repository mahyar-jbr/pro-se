/** SigV4 transport for scoped service-role operations. */
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { Hash } from "@smithy/core/serde";
import { HttpRequest } from "@smithy/core/transport";
import { SignatureV4 } from "@smithy/signature-v4";
import type { GuestRpc } from "../../db/guest.ts";
import { backendOrigin, readRpcResponse, type HearingRpcName, type ScoreRpcName } from "./data-api.ts";

type GuestDataApiEnv = {
  backendUrl?: string;
  awsRegion?: string;
  fetch?: typeof fetch;
};

type ServiceRpcName = Parameters<GuestRpc>[0]["name"] | "read_case_snapshot" | "replace_case_timeline" | HearingRpcName | ScoreRpcName
  | "purge_expired_guests" | "take_due_case_deletions" | "finish_due_case_deletion" | "case_accepts_storage_object"
  | "take_retired_evidence_objects" | "finish_retired_evidence_object"
  | "reserve_guest_pack" | "guest_pack_storage_active" | "take_due_guest_pack_deletions" | "finish_guest_pack_deletion";

/** Sign server-side with the Lambda role's credentials or the local SDK provider. */
export function createServiceRpc({ backendUrl, awsRegion, fetch: send = fetch }: GuestDataApiEnv) {
  const origin = backendOrigin(backendUrl);
  const signer = awsRegion && new SignatureV4({
    credentials: defaultProvider(),
    region: awsRegion,
    service: "amplifygen3",
    sha256: Hash.bind(null, "sha256"),
  });

  return async <T>(name: ServiceRpcName, args: object, signal?: AbortSignal): Promise<T> => {
    if (!origin || !signer) throw new Error("The guest database is unavailable.");
    const url = new URL(`/rest/rpc/${name}`, origin);

    const body = JSON.stringify(args);
    const request = await signer.sign(new HttpRequest({
      method: "POST",
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port ? Number(url.port) : undefined,
      path: url.pathname,
      headers: { host: url.host, "content-type": "application/json" },
      body,
    }));
    const response = await send(url, {
      method: request.method,
      headers: request.headers,
      body,
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
    });
    return readRpcResponse<T>(response);
  };
}

/** Adapt the sample service to the shared transport. */
export function createGuestRpc(env: GuestDataApiEnv): GuestRpc {
  const rpc = createServiceRpc(env);
  return ({ name, args }) => rpc(name, args);
}
