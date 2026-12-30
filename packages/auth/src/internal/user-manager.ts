import { jwtDecode } from "jwt-decode";
import {
  ErrorResponse,
  User,
  UserManager,
  type CreateSignoutRequestArgs,
  type SignoutRedirectArgs,
  type SignoutRequest,
  type UseRefreshTokenArgs,
  type NavigateResponse,
} from "oidc-client-ts";

function logoutRedirectUrl(requestUrl: string, clientId: string): string {
  const url = new URL(requestUrl);
  const hints = url.searchParams.getAll("id_token_hint");
  const idToken = hints[0];
  if (!idToken || hints.length !== 1) return requestUrl;

  let sessionId: unknown;
  try {
    sessionId = jwtDecode<{ sid?: unknown }>(idToken).sid;
  } catch {
    return requestUrl;
  }
  if (typeof sessionId === "string" && sessionId.length > 0) return requestUrl;

  const clients = url.searchParams.getAll("client_id");
  if (clients.length > 1 || (clients.length === 1 && clients[0] !== clientId)) return requestUrl;

  url.searchParams.delete("id_token_hint");
  url.searchParams.set("client_id", clientId);
  return url.toString();
}

const END_SESSION_TIMEOUT_MS = 5000;

// The provider answers a rotated refresh token with its rotation's response for
// five minutes, then treats it as stolen and ends the session. A retry after
// that cannot recover a lost reply, so retries stop a minute short of it and
// leave the refresh lock to the next renewal.
const REFRESH_RETRY_WINDOW_MS = 240_000;
// Starting at 10 s keeps a device to three tries a minute, so many devices
// behind one office address stay under the auth server's per-address limit.
const FIRST_REFRESH_RETRY_DELAY_MS = 10_000;
const MAX_REFRESH_RETRY_DELAY_MS = 30_000;
// Without Web Locks two tabs can send one token at once, and the loser is
// refused while the winner is still storing the rotated token.
const REFUSAL_SETTLE_MS = 2_000;
const MAX_REFRESH_TIMEOUT_SECONDS = 60;

// A refresh that failed in transit may still have rotated the token, so only
// the server's own verdict (an OAuth error or a 4xx) is final. A dropped
// connection, a timeout, a 5xx, or a gateway's HTML error page is retried, as
// is the rare reply that fails validation, until the window ends.
function isFinalRefreshError(err: unknown): boolean {
  if (err instanceof ErrorResponse) {
    return err.error !== "server_error" && err.error !== "temporarily_unavailable";
  }
  return err instanceof Error && /\(4\d\d\)/.test(err.message);
}

// Waits out the backoff (while offline, the rest of the window), ending early
// when the browser comes back online or the tab becomes visible, the moments a
// sleeping or offline device can retry.
function waitBeforeRetry(backoffMs: number, remainingMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      document.removeEventListener("visibilitychange", onVisible);
      resolve();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") done();
    };
    const timer = setTimeout(
      done,
      navigator.onLine ? Math.min(backoffMs, remainingMs) : remainingMs,
    );
    window.addEventListener("online", done);
    document.addEventListener("visibilitychange", onVisible);
  });
}

function isFramed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

async function endSessionInBackground(url: string): Promise<NavigateResponse> {
  await fetch(url, {
    mode: "no-cors",
    credentials: "omit",
    signal: AbortSignal.timeout(END_SESSION_TIMEOUT_MS),
  }).catch(() => undefined);
  return { url };
}

async function clearGateSession(): Promise<void> {
  // The gate has an HttpOnly cookie on the app origin. Standalone deployments
  // can return 404/405 here; their local OIDC session is already gone.
  const response = await fetch("/_hercules/gate/callback/logout", {
    method: "POST",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "manual",
    signal: AbortSignal.timeout(END_SESSION_TIMEOUT_MS),
  });
  if (!response.ok && response.status !== 404 && response.status !== 405) {
    throw new Error("Could not clear the app's sign-in cookie. Please try signing out again.");
  }
}

export class HerculesUserManager extends UserManager {
  // A retry may need the provider's session hint after the local user is gone.
  private pendingLogoutHint?: string;

  // OIDC leaves callback state out of storage. A backend can refresh the token
  // before the callback page reads its return path. Carry that state in memory
  // only for refreshes of the user who supplied it.
  private callback?: { refreshToken: string; subject: string; state: unknown };

  private refreshing?: { refreshToken: string; user: Promise<User> };

  override async storeUser(user: User | null): Promise<void> {
    await super.storeUser(user);
    this.callback =
      user?.refresh_token && user.state !== undefined
        ? { refreshToken: user.refresh_token, subject: user.profile.sub, state: user.state }
        : undefined;
  }

  override async signoutRedirect({
    redirectMethod,
    ...args
  }: SignoutRedirectArgs = {}): Promise<void> {
    // A damaged stored user may be unreadable. Its absence only costs the
    // optional hint and token revocation; removal still works by storage key.
    const user = await this._loadUser().catch(() => null);
    const hint = args.id_token_hint ?? (user ? user.id_token : this.pendingLogoutHint);
    this.pendingLogoutHint = hint;
    await this.removeUser();

    const [request] = await Promise.all([
      this.prepareProviderLogout({ ...args, id_token_hint: hint }, user),
      clearGateSession(),
    ]);
    if (request) await this.navigateToProviderLogout(request, redirectMethod);
    if (this.pendingLogoutHint === hint) this.pendingLogoutHint = undefined;
  }

  private async navigateToProviderLogout(
    request: SignoutRequest,
    redirectMethod: SignoutRedirectArgs["redirectMethod"],
  ) {
    const url = logoutRedirectUrl(request.url, this.settings.client_id);
    if (this.settings.redirectTarget !== "top" && isFramed()) {
      await endSessionInBackground(url);
      return;
    }

    const handle = await this._redirectNavigator.prepare({ redirectMethod });
    try {
      await handle.navigate({
        url,
        state: request.state?.id,
        scriptOrigin: this.settings.iframeScriptOrigin,
      });
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  private async prepareProviderLogout(args: CreateSignoutRequestArgs, user: User | null) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.providerSignoutRequest(args, user),
        new Promise<SignoutRequest | null>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error("The sign-in provider took too long to sign out. Please try again."),
              ),
            END_SESSION_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async providerSignoutRequest(args: CreateSignoutRequestArgs, user: User | null) {
    if (user && this.settings.revokeTokensOnSignout) {
      // revokeTokens() updates the stored user. Revoke the captured tokens
      // directly so a slow response cannot write the signed-out user back.
      for (const type of this.settings.revokeTokenTypes) {
        const token = user[type];
        if (token) await this._client.revokeToken(token, type).catch(() => undefined);
      }
    }
    if (!(await this.metadataService.getEndSessionEndpoint())) return null;
    return this._client.createSignoutRequest({
      request_type: "so:r",
      post_logout_redirect_uri: this.settings.post_logout_redirect_uri,
      ...args,
    });
  }

  // One refresh per token: a caller that arrives while one runs (the recovery
  // gate releases its lock before its refresh ends) gets the same result
  // instead of sending the token again and racing the first refresh.
  protected override _useRefreshToken(args: UseRefreshTokenArgs): Promise<User> {
    const refreshToken = args.state.refresh_token;
    if (this.refreshing?.refreshToken !== refreshToken) {
      const user = this.refresh(args).finally(() => {
        if (this.refreshing?.user === user) this.refreshing = undefined;
      });
      this.refreshing = { refreshToken, user };
    }
    return this.refreshing.user;
  }

  private async refresh(args: UseRefreshTokenArgs): Promise<User> {
    const response = await this.exchangeRefreshToken(args);
    await this.assertSessionUnchanged(args.state.refresh_token);
    const callback = this.callback;
    const refreshed = new User({
      ...args.state,
      ...response,
      userState:
        callback?.refreshToken === args.state.refresh_token &&
        callback.subject === args.state.profile.sub
          ? callback.state
          : response.userState,
    });
    await this.storeUser(refreshed);
    await this.events.load(refreshed);
    return refreshed;
  }

  // A refresh whose reply was lost has usually rotated the token already. The
  // provider replays that rotation for the same token for five minutes, so
  // retry inside that window rather than send the token after it closes, which
  // ends the session. A refused token is dead: forget it so nothing resends it.
  private async exchangeRefreshToken(args: UseRefreshTokenArgs) {
    const refreshToken = args.state.refresh_token;
    // signinSilent passes an undefined timeout, which must not cancel the default.
    // Zero means no timeout.
    const timeout = args.timeoutInSeconds ?? this.settings.silentRequestTimeoutInSeconds;
    const maxTimeout = Math.max(timeout ?? 0, MAX_REFRESH_TIMEOUT_SECONDS);
    const deadline = Date.now() + REFRESH_RETRY_WINDOW_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this._client.useRefreshToken({
          ...args,
          // A slow connection gets longer on each attempt, so it still finishes.
          timeoutInSeconds: timeout ? Math.min(timeout * 2 ** attempt, maxTimeout) : timeout,
        });
      } catch (err) {
        if (err instanceof ErrorResponse && err.error === "invalid_grant") {
          await new Promise((resolve) => setTimeout(resolve, REFUSAL_SETTLE_MS));
          const stored = await this._loadUser().catch(() => null);
          if (stored?.refresh_token === refreshToken) await this.removeUser();
          throw err;
        }
        if (isFinalRefreshError(err)) throw err;
        const backoff = Math.min(
          FIRST_REFRESH_RETRY_DELAY_MS * 2 ** attempt,
          MAX_REFRESH_RETRY_DELAY_MS,
        );
        await waitBeforeRetry(backoff, deadline - Date.now());
        // Checked after the wait: a suspended tab or sleeping device can wake late.
        if (Date.now() >= deadline) throw err;
        await this.assertSessionUnchanged(refreshToken);
      }
    }
  }

  // Logout or another sign-in can replace the session while the refresh
  // is in flight, including from another tab using the same user store.
  private async assertSessionUnchanged(refreshToken: string): Promise<void> {
    if ((await this._loadUser())?.refresh_token !== refreshToken) {
      throw new Error("The session changed while refreshing.");
    }
  }
}
