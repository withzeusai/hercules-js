import {
  useAuth as useOidcAuth,
  type AuthContextProps as OidcAuthContextProps,
} from "react-oidc-context";
import { useCallback, useMemo } from "react";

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
  signout: () => Promise<void>;
  signin: (options?: SigninOptions) => Promise<void>;
}

export function useAuth(): AuthContextProps {
  const auth = useOidcAuth();

  const { signoutRedirect, signinRedirect } = auth;
  const signout = useCallback(async () => {
    // react-oidc-context records navigator failures in auth.error and resolves
    // with null. Callers awaiting signout must also know when a retry is needed.
    if ((await signoutRedirect()) === null) {
      throw new Error("Sign-out could not finish. Please try again.");
    }
  }, [signoutRedirect]);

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
      signout,
      signin,
    } satisfies AuthContextProps;
  }, [auth, signout, signin]);
}
