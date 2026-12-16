import {
  useAuth as useOidcAuth,
  type AuthContextProps as OidcAuthContextProps,
} from "react-oidc-context";
import { useCallback, useContext, useMemo } from "react";
import { HerculesAuthProviderContext } from "../internal/auth-context";

export interface SigninOptions {
  /**
   * In-app path to land on after sign-in (e.g. "/projects/42"). Round-tripped
   * through the OIDC `state` value and surfaced on `auth.user.state` as
   * `{ returnTo }` for the callback page to honor. Defaults to the current
   * URL (path + query + hash) so sign-in returns users to where they were.
   */
  returnTo?: string;
}

export interface AuthContextProps extends OidcAuthContextProps {
  /** Keep offering sign-out until it finishes, even after the local user is gone. */
  signOutPending: boolean;
  signout: () => Promise<void>;
  signin: (options?: SigninOptions) => Promise<void>;
}

export function useAuth(): AuthContextProps {
  const auth = useOidcAuth();

  const provider = useContext(HerculesAuthProviderContext);
  const setSignOut = provider?.setSignOut;
  const { signoutRedirect, signinRedirect } = auth;
  const signOutError = auth.error?.source === "signoutRedirect" ? auth.error : undefined;
  const signout = useCallback(async () => {
    setSignOut?.({ pending: true });
    // react-oidc-context records navigator failures in auth.error and resolves
    // with null. Callers awaiting signout must also know when a retry is needed.
    if ((await signoutRedirect()) === null) {
      throw new Error("Sign-out could not finish. Please try again.");
    }
    // In a frame, success can leave this page mounted with the previous error.
    setSignOut?.({ pending: false, resolvedError: signOutError });
  }, [signoutRedirect, setSignOut, signOutError]);

  const signin = useCallback(
    async (options?: SigninOptions) => {
      const returnTo =
        options?.returnTo ??
        window.location.pathname + window.location.search + window.location.hash;
      await signinRedirect({ state: { returnTo } });
    },
    [signinRedirect],
  );

  return useMemo(() => {
    return {
      ...auth,
      error: auth.error === provider?.signOut.resolvedError ? undefined : auth.error,
      signOutPending: provider?.signOut.pending ?? false,
      signout,
      signin,
    } satisfies AuthContextProps;
  }, [auth, provider, signout, signin]);
}
