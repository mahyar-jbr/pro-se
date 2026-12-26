/**
 * Sign-in through Gen 3's own client, in token mode (D79). The session is kept in this tab's
 * sessionStorage and sent to the backend in a header, never as a cookie, so sign-in works in
 * Safari and closing the tab signs you out. The API gets the session's short-lived JWT as
 * `Authorization: Bearer`; Gen 3's client mints a fresh one when it runs out.
 */
import type { AuthClientApi } from "@aws-amplifygen3/backend-client-js";
import { ApiRequestError, MESSAGES } from "../api/client";

export type User = { id: string; email: string };

export type AuthClient = {
  getSession: () => Promise<User | null>;
  signUp: (email: string, password: string) => Promise<User>;
  signIn: (email: string, password: string) => Promise<User>;
  signOut: () => Promise<void>;
  /** A token for the API, or null when signed out. Throws when the backend can't say, for example while it wakes. */
  getToken: () => Promise<string | null>;
  /**
   * Emails a link to choose a new password, pointing at `redirectTo`. It answers the same whether or
   * not there's an account for the email, so nobody can use it to find out who has one.
   */
  requestReset: (email: string, redirectTo: string) => Promise<void>;
  /** Sets a new password with the one-time token from the emailed link. Every session ends: nobody is signed in after. */
  resetPassword: (token: string, newPassword: string) => Promise<void>;
};

/** A sign-in problem with a message that is safe to show. */
export class AuthError extends Error {}

/** A reset link that has expired, was used already, or was never right. */
export const LINK_DEAD = "This link doesn't work anymore. It may have expired or been used already.";

/** The reset link can't be used: the person needs a new one. */
export class ResetLinkError extends AuthError {
  constructor() {
    super(LINK_DEAD);
  }
}

const WRONG_PASSWORD = "That email and password don't match. Check them and try again.";
const ACCOUNT_EXISTS = "There's already an account with that email. Sign in instead.";
const TOO_SHORT = "Use at least 8 characters for your password.";
const CHECK_EMAIL = "Check the email address.";

/** The backend's error codes, Gen 3's and Better Auth's own, in plain words. */
const PLAIN: Record<string, string> = {
  invalid_credentials: WRONG_PASSWORD,
  INVALID_EMAIL_OR_PASSWORD: WRONG_PASSWORD,
  INVALID_PASSWORD: WRONG_PASSWORD,
  user_already_exists: ACCOUNT_EXISTS,
  email_exists: ACCOUNT_EXISTS,
  USER_ALREADY_EXISTS: ACCOUNT_EXISTS,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: ACCOUNT_EXISTS,
  weak_password: TOO_SHORT,
  PASSWORD_TOO_SHORT: TOO_SHORT,
  PASSWORD_TOO_LONG: "Use a shorter password.",
  email_address_invalid: CHECK_EMAIL,
  INVALID_EMAIL: CHECK_EMAIL,
};

/** A reset link's own refusals, from Better Auth and Gen 3. */
const DEAD_LINK_CODES = new Set(["INVALID_TOKEN", "invalid_token", "TOKEN_EXPIRED", "otp_expired"]);

export const MIN_PASSWORD = 8;

/** Where a reset email's link opens, on whichever site sent it. */
export const RESET_PATH = "/reset-password";

/** The part of Gen 3's auth client Pro Se uses. Tests pass a stand-in. */
export type Gen3Auth = Pick<AuthClientApi, "signIn" | "signUp" | "signOut" | "getSession" | "$store" | "requestPasswordReset" | "resetPassword">;

/** When sign-in can't work on this page: nobody is signed in, and signing in says why, plainly. */
function unavailable(message: string): AuthClient {
  const refuse = async (): Promise<never> => {
    throw new AuthError(message);
  };
  return {
    getSession: async () => null,
    signUp: refuse,
    signIn: refuse,
    signOut: async () => {},
    getToken: async () => null,
    requestReset: refuse,
    resetPassword: refuse,
  };
}

/**
 * A sign-in client for this app's Gen 3 backend, from its address and publishable key (both public).
 * Gen 3's client loads in its own file as the app starts, so the first page never waits for it.
 */
export function createAuthClient(backendUrl: string, publishableKey: string): AuthClient {
  if (!backendUrl || !publishableKey) {
    console.error("AMPLIFY_BACKEND_URL or AMPLIFY_BACKEND_PUBLISHABLE_KEY isn't set, so sign-in can't reach the backend.");
    return unavailable(MESSAGES.server);
  }
  const ready: Promise<AuthClient> = import("@aws-amplifygen3/backend-client-js").then(
    ({ createClient }) => {
      const backend = createClient(backendUrl, publishableKey, {
        // Token mode keeps the session out of cookies, so Safari doesn't drop it as a third-party
        // cookie, and sessionStorage forgets it when the tab closes (a shared computer at a library).
        auth: { authMode: "token", sessionStore: "sessionStorage" },
      });
      return authClientOver(backend.auth);
    },
    () => unavailable(MESSAGES.network), // offline as the page loaded; a reload tries again
  );
  return {
    getSession: async () => (await ready).getSession(),
    signUp: async (email, password) => (await ready).signUp(email, password),
    signIn: async (email, password) => (await ready).signIn(email, password),
    signOut: async () => (await ready).signOut(),
    getToken: async () => (await ready).getToken(),
    requestReset: async (email, redirectTo) => (await ready).requestReset(email, redirectTo),
    resetPassword: async (token, newPassword) => (await ready).resetPassword(token, newPassword),
  };
}

/** Pro Se's sign-in, over Gen 3's auth client. */
export function authClientOver(auth: Gen3Auth): AuthClient {
  const plainError = (error: { code?: string; status?: number }) =>
    new AuthError((error.code && PLAIN[error.code]) || (error.status === 0 ? MESSAGES.network : MESSAGES.server));

  const userOf = (user: { id: string; email?: string } | null | undefined): User => {
    if (!user) throw new AuthError(MESSAGES.server);
    return { id: user.id, email: user.email ?? "" };
  };

  return {
    async getSession() {
      const { data, error } = await auth.getSession();
      return error || !data.session ? null : userOf(data.session.user);
    },
    async signUp(email, password) {
      // The backend needs a name. We don't ask for one, so nothing personal is stored beyond the email.
      const { data, error } = await auth.signUp.email({ email, password, name: "Pro Se user" });
      if (error) throw plainError(error);
      return userOf(data.user);
    },
    async signIn(email, password) {
      const { data, error } = await auth.signIn.email({ email, password });
      if (error) throw plainError(error);
      return userOf(data.user);
    },
    async signOut() {
      await auth.signOut();
    },
    async getToken() {
      // Gen 3's client answers from this tab's own session, so a guest's calls make no request. Don't ask
      // its likelySignedIn flag first: when Sign in is pressed before the client has loaded, the flag
      // still says false just after the sign-in, and the first call would go out with no token.
      const { data, error } = await auth.getSession();
      // An error never means signed out: the token ran out, and the backend couldn't give a new one, for example
      // while it wakes. Without a token the call would only hear "Sign in", so it fails as one to make again.
      if (error) throw error.status ? new ApiRequestError("server_error", MESSAGES.server, error.status) : new ApiRequestError("network", MESSAGES.network, null);
      return data.session?.access_token ?? null;
    },
    async requestReset(email, redirectTo) {
      // Gen 3 adds the one-time token to redirectTo, which must be one of the backend's trusted origins
      const { error } = await auth.requestPasswordReset({ email, redirectTo });
      if (error) throw plainError(error);
    },
    async resetPassword(token, newPassword) {
      const { error } = await auth.resetPassword({ token, newPassword });
      if (error) {
        // A password the backend refuses has its own words. Any other refusal is the link's (expired,
        // used, or cut short when copied), and the way on is a new one.
        if (error.code && DEAD_LINK_CODES.has(error.code)) throw new ResetLinkError();
        if (error.code && PLAIN[error.code]) throw plainError(error);
        if (error.status && error.status >= 400 && error.status < 500 && error.status !== 429) throw new ResetLinkError();
        throw plainError(error);
      }
      // The reset ended every session on the server. Forget this tab's too, if it held one.
      if (auth.$store.get().likelySignedIn !== false) await auth.signOut();
    },
  };
}
