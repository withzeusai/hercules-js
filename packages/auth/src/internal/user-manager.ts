import { jwtDecode } from "jwt-decode";
import {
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

  protected override async _useRefreshToken(args: UseRefreshTokenArgs): Promise<User> {
    const response = await this._client.useRefreshToken({
      timeoutInSeconds: this.settings.silentRequestTimeoutInSeconds,
      ...args,
    });
    // Logout or another sign-in can replace the session while the refresh
    // is in flight, including from another tab using the same user store.
    if ((await this._loadUser())?.refresh_token !== args.state.refresh_token) {
      throw new Error("The session changed while refreshing.");
    }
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
}
