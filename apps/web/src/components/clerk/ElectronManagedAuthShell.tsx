import type { ReactNode } from "react";

export function ElectronManagedAuthShell({
  children,
}: {
  readonly children: ReactNode;
  readonly publishableKey?: string;
}) {
  return <>{children}</>;
}

export default ElectronManagedAuthShell;

