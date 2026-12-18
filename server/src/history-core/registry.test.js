import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CommandRegistry } from './registry.js';
import { HistoryCoreError } from './errors.js';

const target = { type: 'card', id: 'card_1' };
const patch = {
  scope: 'property',
  target,
  path: ['title'],
  before: { present: true, value: 'Plan' },
  after: { present: true, value: 'Ship' },
};

function definition(overrides = {}) {
  return {
    domain: 'board',
    type: 'card.rename',
    version: 1,
    payloadSchema: z.object({ cardId: z.string(), title: z.string() }).strict(),
    plan: vi.fn(async ({ payload }) => ({
      command: { domain: 'board', type: 'card.rename', version: 1 },
      targets: [target],
      summary: { label: `Renamed to ${payload.title}` },
      apply: { patches: [patch] },
      undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
      redo: { patches: [patch] },
    })),
    ...overrides,
  };
}

describe('generic history command registry', () => {
  it('resolves exact command versions, validates payloads, and returns a validated plan', async () => {
    const planner = vi.fn(async ({ payload, actor }) => ({
      command: { domain: 'board', type: 'card.rename', version: 1 },
      targets: [target],
      summary: { label: `Renamed to ${payload.title} by ${actor.id}` },
      apply: { patches: [patch] },
      undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
      redo: { patches: [patch] },
    }));
    const registry = new CommandRegistry().register(definition({ plan: planner }));
    const plan = await registry.plan(
      {
        contractVersion: 1,
        workspaceId: 'workspace_1',
        command: { domain: 'board', type: 'card.rename', version: 1 },
        expectedRevision: 7,
        idempotencyKey: 'request-key-0001',
        payload: { cardId: 'card_1', title: 'Ship' },
      },
      { actor: { id: 'user_1' } },
    );

    expect(plan.summary.label).toBe('Renamed to Ship by user_1');
    expect(planner).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace_1',
        expectedRevision: 7,
        payload: { cardId: 'card_1', title: 'Ship' },
        actor: { id: 'user_1' },
      }),
    );
  });

  it('rejects duplicate registrations and unknown command versions', async () => {
    const registry = new CommandRegistry().register(definition());
    expect(() => registry.register(definition())).toThrowError(
      expect.objectContaining({ code: 'DUPLICATE_COMMAND' }),
    );

    await expect(
      registry.plan({
        contractVersion: 1,
        workspaceId: 'workspace_1',
        command: { domain: 'board', type: 'card.rename', version: 2 },
        expectedRevision: 0,
        idempotencyKey: 'request-key-0001',
        payload: { cardId: 'card_1', title: 'Ship' },
      }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_COMMAND' });
  });

  it('rejects invalid payloads and planners that return a different command identity', async () => {
    const registry = new CommandRegistry().register(definition());
    const request = {
      contractVersion: 1,
      workspaceId: 'workspace_1',
      command: { domain: 'board', type: 'card.rename', version: 1 },
      expectedRevision: 0,
      idempotencyKey: 'request-key-0001',
      payload: { cardId: 'card_1', title: 9 },
    };
    await expect(registry.plan(request)).rejects.toMatchObject({ name: 'ZodError' });

    const mismatched = new CommandRegistry().register(
      definition({
        plan: async () => ({
          command: { domain: 'notes', type: 'note.rename', version: 1 },
          targets: [target],
          summary: { label: 'Wrong domain' },
          apply: { patches: [patch] },
          undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
          redo: { patches: [patch] },
        }),
      }),
    );
    await expect(
      mismatched.plan({
        ...request,
        command: { domain: 'board', type: 'card.rename', version: 1 },
        payload: { cardId: 'card_1', title: 'Ship' },
      }),
    ).rejects.toMatchObject({ code: 'COMMAND_IDENTITY_MISMATCH' });
  });

  it('rejects invalid registrations with a domain-neutral core error', () => {
    expect(() => new CommandRegistry().register({ domain: 'board' })).toThrowError(HistoryCoreError);
  });
});
