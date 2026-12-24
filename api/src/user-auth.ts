import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { backendOrigin } from "./data-api.ts";

type UserAuthEnv = { backendUrl?: string; publishableKey?: string; fetch?: typeof fetch };

/** The backend's keys couldn't be read, so nobody's token can be checked: our trouble, never "Sign in". */
class KeysUnreadable extends Error {}

/** Verify the Gen 3 access token against keys and claims bound to the configured backend. */
export function createUserVerifier({ backendUrl, publishableKey, fetch }: UserAuthEnv) {
  const origin = backendOrigin(backendUrl);
  const remote = origin && publishableKey && createRemoteJWKSet(new URL("/auth/jwks", origin), {
    [customFetch]: fetch,
    // The backend sleeps when it's idle, and about 1 wake-up in 10 takes longer than 5 seconds.
    timeoutDuration: 10_000,
    headers: { apikey: publishableKey },
  });
  const keys: JWTVerifyGetKey | undefined = remote ? async (header, token) => {
    try {
      return await remote(header, token);
    } catch (cause) {
      // Only these two are about the token: its key isn't one of ours, or it doesn't say which one.
      if (cause instanceof errors.JWKSNoMatchingKey || cause instanceof errors.JWKSMultipleMatchingKeys) throw cause;
      throw new KeysUnreadable("The sign-in keys couldn't be read.", { cause });
    }
  } : undefined;
  return async (authorization: string): Promise<{ jwt: string; userId: string } | null> => {
    if (!origin || !keys || authorization.length > 8192) return null;
    const jwt = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization)?.[1];
    if (!jwt) return null;
    try {
      const { payload } = await jwtVerify(jwt, keys, {
        algorithms: ["ES256"],
        issuer: origin.origin,
        audience: origin.origin,
        requiredClaims: ["sub", "exp"],
      });
      return typeof payload.sub === "string" && payload.sub.trim()
        ? { jwt, userId: payload.sub }
        : null;
    } catch (error) {
      // The routes let this one through, so the app answers 500.
      if (error instanceof KeysUnreadable) throw error;
      return null;
    }
  };
}

/** Resolve either a verified Bearer token or a well-formed guest credential. */
export function createRequestAccess(env: UserAuthEnv) {
  const verify = createUserVerifier(env);
  return async (headers: Headers) => {
    const authorization = headers.get("Authorization");
    if (authorization !== null) {
      const user = await verify(authorization);
      return user ? { kind: "signed-in" as const, ...user } : null;
    }
    const token = headers.get("X-Guest-Token");
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? { kind: "guest" as const, token } : null;
  };
}
