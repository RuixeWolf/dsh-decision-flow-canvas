import { z } from 'zod';
import type { JsonValue } from '../canonical-json.js';
import {
  isIsoTimestamp,
  isNativeRunId,
  isNativeSessionId,
  isNativeWorkspaceId,
  isRevision,
  isUuid,
  type CandidateGroupId,
  type DecisionBatchId,
  type DecisionId,
  type HandoffId,
  type IsoTimestamp,
  type ManifestId,
  type NativeRunId,
  type NativeSessionId,
  type NativeWorkspaceId,
  type NodeId,
  type OperationId,
  type OptionId,
  type Revision,
  type SnapshotId,
  type StageId,
  type WorkflowId,
} from '../ids.js';

const uuidString = z.string().refine(isUuid, 'invalid_uuid');

export const workflowIdSchema = uuidString.transform((value) => value as WorkflowId);
export const nodeIdSchema = uuidString.transform((value) => value as NodeId);
export const candidateGroupIdSchema = uuidString.transform((value) => value as CandidateGroupId);
export const stageIdSchema = uuidString.transform((value) => value as StageId);
export const decisionIdSchema = uuidString.transform((value) => value as DecisionId);
export const decisionBatchIdSchema = uuidString.transform((value) => value as DecisionBatchId);
export const optionIdSchema = uuidString.transform((value) => value as OptionId);
export const snapshotIdSchema = uuidString.transform((value) => value as SnapshotId);
export const operationIdSchema = uuidString.transform((value) => value as OperationId);
export const manifestIdSchema = uuidString.transform((value) => value as ManifestId);
export const handoffIdSchema = uuidString.transform((value) => value as HandoffId);

export const isoTimestampSchema = z
  .string()
  .refine(isIsoTimestamp, 'invalid_iso_timestamp')
  .transform((value) => value as IsoTimestamp);

export const revisionSchema = z
  .number()
  .refine(isRevision, 'invalid_revision')
  .transform((value) => value as Revision);

export const nativeSessionIdSchema = z
  .string()
  .refine(isNativeSessionId, 'invalid_native_session_id')
  .transform((value) => value as NativeSessionId);

export const nativeRunIdSchema = z
  .string()
  .refine(isNativeRunId, 'invalid_native_run_id')
  .transform((value) => value as NativeRunId);

export const nativeWorkspaceIdSchema = z
  .string()
  .refine(isNativeWorkspaceId, 'invalid_native_workspace_id')
  .transform((value) => value as NativeWorkspaceId);

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);
