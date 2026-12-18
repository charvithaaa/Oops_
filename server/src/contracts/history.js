import { z } from 'zod';

const contractVersion = z.literal(1);
const nonNegativeRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const positiveSequence = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
const domainName = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/);
const typeName = z.string().min(1).max(96).regex(/^[a-z][a-z0-9]*(?:[.-][a-z][a-zA-Z0-9]*)*$/);
const idempotencyKey = z.string().min(16).max(128).regex(/^[A-Za-z0-9._~-]+$/);
const requestHash = z.string().regex(/^[0-9a-f]{64}$/);

const forbiddenSegments = new Set(['__proto__', 'prototype', 'constructor']);
const safeObjectKey = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*$/)
  .refine((value) => !forbiddenSegments.has(value), 'Unsafe object key');
const pathSegment = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*$/)
  .refine((value) => !forbiddenSegments.has(value), 'Unsafe path segment');

const rawJsonValueSchema = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.string().max(10000),
    z.number().finite(),
    z.array(rawJsonValueSchema).max(1000),
    z.record(safeObjectKey, rawJsonValueSchema),
  ]),
);

function validateJsonLimits(value, context, { maxTopLevelKeys = Infinity } = {}) {
  let nodeCount = 0;
  let keyCount = 0;
  let tooDeep = false;
  const pending = [{ value, depth: 0 }];

  while (pending.length) {
    const current = pending.pop();
    nodeCount += 1;
    if (current.depth > 12) tooDeep = true;
    if (Array.isArray(current.value)) {
      for (const child of current.value) pending.push({ value: child, depth: current.depth + 1 });
    } else if (current.value && typeof current.value === 'object') {
      const entries = Object.entries(current.value);
      keyCount += entries.length;
      for (const [, child] of entries) {
        pending.push({ value: child, depth: current.depth + 1 });
      }
    }
  }

  if (tooDeep) context.addIssue({ code: 'custom', message: 'JSON value exceeds maximum depth' });
  if (nodeCount > 5000) {
    context.addIssue({ code: 'custom', message: 'JSON value exceeds maximum element count' });
  }
  if (keyCount > 1000) {
    context.addIssue({ code: 'custom', message: 'JSON value exceeds maximum object key count' });
  }
  if (
    maxTopLevelKeys !== Infinity &&
    value &&
    !Array.isArray(value) &&
    typeof value === 'object' &&
    Object.keys(value).length > maxTopLevelKeys
  ) {
    context.addIssue({
      code: 'custom',
      message: `JSON object exceeds maximum of ${maxTopLevelKeys} top-level keys`,
    });
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 65536) {
    context.addIssue({ code: 'custom', message: 'JSON value exceeds maximum encoded size' });
  }
}

const jsonValueSchema = rawJsonValueSchema.superRefine((value, context) => {
  validateJsonLimits(value, context);
});

export const jsonValueSchemaV1 = jsonValueSchema;

const propertyStateSchema = z.discriminatedUnion('present', [
  z.object({ present: z.literal(false) }).strict(),
  z.object({ present: z.literal(true), value: jsonValueSchema }).strict(),
]);

const resourcePatchSchema = z
  .object({
    scope: z.literal('resource'),
    target: z.object({ type: typeName, id }).strict(),
    before: propertyStateSchema,
    after: propertyStateSchema,
  })
  .strict()
  .refine((patch) => patch.before.present !== patch.after.present, 'Resource patch must create or remove a resource');

const propertyPatchSchema = z
  .object({
    scope: z.literal('property'),
    target: z.object({ type: typeName, id }).strict(),
    path: z.array(pathSegment).min(1).max(16),
    before: propertyStateSchema,
    after: propertyStateSchema,
  })
  .strict()
  .refine(
    (patch) =>
      patch.before.present !== patch.after.present ||
      !patch.before.present ||
      JSON.stringify(patch.before.value) !== JSON.stringify(patch.after.value),
    'Property patch must change presence or value',
  );

export const historyPatchSchemaV1 = z.discriminatedUnion('scope', [
  resourcePatchSchema,
  propertyPatchSchema,
]);

export const patchRecipeSchemaV1 = z
  .object({
    patches: z.array(historyPatchSchemaV1).min(1).max(100),
  })
  .strict()
  .superRefine((recipe, context) => {
    const seen = new Set();
    recipe.patches.forEach((patch, index) => {
      const path = patch.scope === 'resource' ? '$resource' : patch.path.join('.');
      const key = `${patch.target.type}:${patch.target.id}:${path}`;
      if (seen.has(key)) {
        context.addIssue({
          code: 'custom',
          path: ['patches', index],
          message: 'A recipe may change a target path only once',
        });
      }
      seen.add(key);
    });
  });

export const historyCommandRequestSchemaV1 = z
  .object({
    contractVersion,
    workspaceId: id,
    command: z
      .object({
        domain: domainName,
        type: typeName,
        version: z.number().int().min(1).max(1000),
      })
      .strict(),
    expectedRevision: nonNegativeRevision,
    idempotencyKey,
    payload: z
      .record(safeObjectKey, rawJsonValueSchema)
      .superRefine((payload, context) => {
        validateJsonLimits(payload, context, { maxTopLevelKeys: 64 });
        if (['apply', 'undo', 'redo', 'patch', 'patches'].some((key) => key in payload)) {
          context.addIssue({
            code: 'custom',
            message: 'Command payload cannot contain patches or transition recipes',
          });
        }
      })
  })
  .strict();

export const registeredCommandPlanSchemaV1 = z
  .object({
    command: z
      .object({
        domain: domainName,
        type: typeName,
        version: z.number().int().min(1).max(1000),
      })
      .strict(),
    targets: z.array(z.object({ type: typeName, id }).strict()).min(1).max(100),
    summary: z
      .object({
        label: z.string().min(1).max(120),
        detail: z.string().max(500).optional(),
      })
      .strict(),
    apply: patchRecipeSchemaV1,
    undo: patchRecipeSchemaV1,
    redo: patchRecipeSchemaV1,
  })
  .strict()
  .superRefine((plan, context) => {
    const seen = new Set();
    plan.targets.forEach((target, index) => {
      const key = `${target.type}:${target.id}`;
      if (seen.has(key)) {
        context.addIssue({
          code: 'custom',
          path: ['targets', index],
          message: 'Command plan targets must be unique',
        });
      }
      seen.add(key);
    });
  });

const eventBase = {
  eventVersion: contractVersion,
  id,
  workspaceId: id,
  sequence: positiveSequence,
  actorId: id,
  createdAt: z.iso.datetime({ offset: true }),
  revisionBefore: nonNegativeRevision,
  revisionAfter: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
};

const revisionAdvancesOnce = (event) => event.revisionAfter === event.revisionBefore + 1;

export const commandHistoryEventSchemaV1 = z
  .object({
    ...eventBase,
    kind: z.literal('command'),
    command: z
      .object({
        domain: domainName,
        type: typeName,
        version: z.number().int().min(1).max(1000),
      })
      .strict(),
    targets: z.array(z.object({ type: typeName, id }).strict()).min(1).max(100),
    summary: z
      .object({
        label: z.string().min(1).max(120),
        detail: z.string().max(500).optional(),
      })
      .strict(),
    idempotencyKey,
    apply: patchRecipeSchemaV1,
    undo: patchRecipeSchemaV1,
    redo: patchRecipeSchemaV1,
  })
  .strict()
  .refine(revisionAdvancesOnce, 'Revision must advance exactly once');

export const transitionHistoryEventSchemaV1 = z
  .object({
    ...eventBase,
    kind: z.enum(['undo', 'redo']),
    targetEventId: id,
    idempotencyKey,
    applied: patchRecipeSchemaV1,
  })
  .strict()
  .refine(revisionAdvancesOnce, 'Revision must advance exactly once');

export const historyEventSchemaV1 = z.discriminatedUnion('kind', [
  commandHistoryEventSchemaV1,
  transitionHistoryEventSchemaV1,
]);

export const historyTransitionRequestSchemaV1 = z
  .object({
    contractVersion,
    workspaceId: id,
    expectedRevision: nonNegativeRevision,
    idempotencyKey,
  })
  .strict();

export const historyIdempotencyReceiptSchemaV1 = z
  .object({
    receiptVersion: contractVersion,
    workspaceId: id,
    actorId: id,
    idempotencyKey,
    requestHash,
    createdAt: z.iso.datetime({ offset: true }),
    response: z
      .object({
        status: z.number().int().min(200).max(299),
        body: jsonValueSchema,
      })
      .strict(),
  })
  .strict();

export const historyContractVersions = Object.freeze({
  contract: 1,
  event: 1,
  patch: 1,
});
