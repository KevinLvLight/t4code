import type { ReactNode } from "react";

export function BrowserManagedAuthShell({
  children,
}: {
  readonly children: ReactNode;
  readonly publishableKey?: string;
}) {
  return <>{children}</>;
}

export default BrowserManagedAuthShell;

