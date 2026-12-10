import type { ReactNode } from "react";

export type ClerkProviderProps = {
  readonly children?: ReactNode;
  readonly [key: string]: unknown;
};

export function ClerkProvider({ children }: ClerkProviderProps) {
  return <>{children}</>;
}

export function UserButton(_props: Record<string, unknown>) {
  return null;
}

export function useAuth(_opts?: unknown) {
  return {
    isLoaded: true,
    isSignedIn: false as const,
    userId: null as string | null,
    sessionId: null as string | null,
    orgId: null as string | null,
    getToken: async (_opts?: unknown) => null as string | null,
    signOut: async (_opts?: unknown) => {},
  };
}

export function useClerk() {
  return {
    loaded: true,
    status: "ready" as string,
    session: null as {
      readonly id?: string;
      readonly user?: { readonly id?: string };
      readonly getToken: (opts?: unknown) => Promise<string | null>;
    } | null,
    user: null as {
      readonly id: string;
      readonly primaryEmailAddress?: { readonly emailAddress: string } | null;
      readonly fullName?: string | null;
    } | null,
    openSignIn: (_opts?: unknown) => {},
    openSignUp: (_opts?: unknown) => {},
    openUserProfile: (_opts?: unknown) => {},
    redirectToSignIn: async (_opts?: unknown) => {},
    signOut: async (_opts?: unknown) => {},
    addListener: (_cb: unknown) => () => {},
  };
}

export function passkeys() {
  return undefined;
}
