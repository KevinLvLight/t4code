import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const agentSessionScan = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:scan",
  tag: WS_METHODS.agentSessionsScan,
  staleTimeMs: 30_000,
  idleTtlMs: 5 * 60_000,
});

export const agentSessionImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:import",
  tag: WS_METHODS.agentSessionsImport,
});

export const agentSessionListTree = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:list-tree",
  tag: WS_METHODS.agentSessionsListTree,
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
});

export const agentSessionImportSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:import-session",
  tag: WS_METHODS.agentSessionsImportSession,
});

export const agentSessionForkSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:fork-session",
  tag: WS_METHODS.agentSessionsForkSession,
});

export const agentSessionDeleteNativeSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:delete-native-session",
  tag: WS_METHODS.agentSessionsDeleteNativeSession,
});

export const agentSessionDeleteWorkspaceSessions = createEnvironmentRpcCommand(
  connectionAtomRuntime,
  {
    label: "environment-data:agent-sessions:delete-workspace-sessions",
    tag: WS_METHODS.agentSessionsDeleteWorkspaceSessions,
  },
);

export const agentSessionDismissSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:dismiss-session",
  tag: WS_METHODS.agentSessionsDismissSession,
});

export const agentSessionGetLineage = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:get-lineage",
  tag: WS_METHODS.agentSessionsGetLineage,
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
});
