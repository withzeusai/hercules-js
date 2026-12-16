import { createContext } from "react";
import type { UserManager } from "oidc-client-ts";
import type { ErrorContext } from "react-oidc-context";

export interface SignOutState {
  pending: boolean;
  resolvedError?: ErrorContext;
}

export interface HerculesAuthProviderContext {
  signOut: SignOutState;
  setSignOut: (state: SignOutState) => void;
  userManager: UserManager;
  impersonationStorageKey: string;
}

export const HerculesAuthProviderContext = createContext<HerculesAuthProviderContext | null>(null);
