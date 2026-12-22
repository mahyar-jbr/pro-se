type DataApiEnv = {
  backendUrl?: string;
  publishableKey?: string;
  fetch?: typeof fetch;
};

export type HearingRpcName = "start_hearing_round" | "hearing_turn_context" | "save_hearing_turn";
type EvidenceRpcName = "reserve_evidence_upload" | "reserve_evidence_replacement" | "claim_current_evidence_read"
  | "finish_current_evidence_read" | "evidence_download_objects";
export type ScoreRpcName = "claim_round_score" | "finish_round_score" | "save_round_feedback";
type CaseRpcName = "read_case_snapshot" | "replace_case_timeline" | "list_owned_cases" | "create_owned_case" | "edit_owned_case" | "begin_owned_case_deletion" | "finish_owned_case_deletion" | "owned_pack_deadline";

/** The trusted Amplify origin. HTTP is supported only by the loopback emulator. */
export function backendOrigin(value?: string): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) return;
    return url;
  } catch {
    return;
  }
}

/** Keep only the status and the database codes that the services handle. */
export async function readRpcResponse<T>(response: Response): Promise<T> {
  if (response.ok) return response.status === 204 ? null as T : response.json();
  const error = await response.json().catch(() => null);
  const code = ["23503", "42501", "22023", "WRITE_CONFLICT"].includes(error?.code) ? error.code : undefined;
  throw Object.assign(new Error("The database request failed."), { status: response.status, code });
}

/** The caller's original verified JWT is the only identity used for user RPCs. */
export function createUserRpc({ backendUrl, publishableKey, fetch: send = fetch }: DataApiEnv) {
  const origin = backendOrigin(backendUrl);
  return async <T>(name: CaseRpcName | HearingRpcName | ScoreRpcName | EvidenceRpcName, jwt: string, args: object): Promise<T> => {
    if (!origin || !publishableKey) throw new Error("The user database is unavailable.");
    const response = await send(new URL(`/rest/rpc/${name}`, origin), {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, apikey: publishableKey, "content-type": "application/json" },
      body: JSON.stringify(args),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return readRpcResponse<T>(response);
  };
}
