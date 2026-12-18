import { describe, expect, it } from 'vitest';
import { applyPatchRecipe, invertPatchRecipe } from './patches.js';
import { HistoryCoreError } from './errors.js';

const card = { type: 'card', id: 'card_1' };
const key = JSON.stringify(['card', 'card_1']);

describe('generic history patch recipes', () => {
  it('applies nested property patches immutably and derives a reversed inverse', () => {
    const initial = new Map([[key, { title: 'Plan', meta: { color: 'blue' } }]]);
    const recipe = {
      patches: [
        {
          scope: 'property',
          target: card,
          path: ['title'],
          before: { present: true, value: 'Plan' },
          after: { present: true, value: 'Ship' },
        },
        {
          scope: 'property',
          target: card,
          path: ['meta', 'color'],
          before: { present: true, value: 'blue' },
          after: { present: true, value: 'green' },
        },
      ],
    };

    const changed = applyPatchRecipe(initial, recipe);
    expect(changed.get(key)).toEqual({ title: 'Ship', meta: { color: 'green' } });
    expect(initial.get(key)).toEqual({ title: 'Plan', meta: { color: 'blue' } });

    const restored = applyPatchRecipe(changed, invertPatchRecipe(recipe));
    expect(restored.get(key)).toEqual(initial.get(key));
  });

  it('distinguishes an absent property from an explicit null during apply and inverse', () => {
    const initial = new Map([[key, {}]]);
    const recipe = {
      patches: [
        {
          scope: 'property',
          target: card,
          path: ['description'],
          before: { present: false },
          after: { present: true, value: null },
        },
      ],
    };
    const withNull = applyPatchRecipe(initial, recipe);
    expect(Object.hasOwn(withNull.get(key), 'description')).toBe(true);
    expect(withNull.get(key).description).toBeNull();
    const restored = applyPatchRecipe(withNull, invertPatchRecipe(recipe));
    expect(Object.hasOwn(restored.get(key), 'description')).toBe(false);
  });

  it('creates and removes whole resources without mutating the input map', () => {
    const initial = new Map();
    const recipe = {
      patches: [
        {
          scope: 'resource',
          target: card,
          before: { present: false },
          after: { present: true, value: { title: 'New card' } },
        },
      ],
    };
    const created = applyPatchRecipe(initial, recipe);
    expect(created.get(key)).toEqual({ title: 'New card' });
    expect(initial.has(key)).toBe(false);
    const removed = applyPatchRecipe(created, invertPatchRecipe(recipe));
    expect(removed.has(key)).toBe(false);
  });

  it('applies the declarative create -> Trash -> restore recipe cycle', () => {
    const initial = new Map();
    const activeNote = { title: 'Interview notes', content: '', deletedAt: null };
    const create = {
      patches: [
        {
          scope: 'resource',
          target: { type: 'note', id: 'note_1' },
          before: { present: false },
          after: { present: true, value: activeNote },
        },
      ],
    };
    const trash = {
      patches: [
        {
          scope: 'property',
          target: { type: 'note', id: 'note_1' },
          path: ['deletedAt'],
          before: { present: true, value: null },
          after: { present: true, value: '2026-12-18T12:01:00.000Z' },
        },
      ],
    };
    const restore = {
      patches: [
        {
          scope: 'property',
          target: { type: 'note', id: 'note_1' },
          path: ['deletedAt'],
          before: { present: true, value: '2026-12-18T12:01:00.000Z' },
          after: { present: true, value: null },
        },
      ],
    };

    const active = applyPatchRecipe(initial, create);
    const trashed = applyPatchRecipe(active, trash);
    const restored = applyPatchRecipe(trashed, restore);
    expect(trashed.get(JSON.stringify(['note', 'note_1']))).toMatchObject({
      title: 'Interview notes',
      deletedAt: '2026-12-18T12:01:00.000Z',
    });
    expect(restored.get(JSON.stringify(['note', 'note_1']))).toEqual(activeNote);
  });

  it('rejects stale preconditions and leaves the original state unchanged', () => {
    const initial = new Map([[key, { title: 'Changed elsewhere' }]]);
    const recipe = {
      patches: [
        {
          scope: 'property',
          target: card,
          path: ['title'],
          before: { present: true, value: 'Plan' },
          after: { present: true, value: 'Ship' },
        },
      ],
    };
    expect(() => applyPatchRecipe(initial, recipe)).toThrowError(
      expect.objectContaining({ code: 'PATCH_CONFLICT' }),
    );
    expect(initial.get(key)).toEqual({ title: 'Changed elsewhere' });
  });

  it('rejects missing path parents and does not create implicit nested objects', () => {
    const initial = new Map([[key, {}]]);
    const recipe = {
      patches: [
        {
          scope: 'property',
          target: card,
          path: ['meta', 'color'],
          before: { present: false },
          after: { present: true, value: 'blue' },
        },
      ],
    };
    expect(() => applyPatchRecipe(initial, recipe)).toThrowError(
      expect.objectContaining({ code: 'PATCH_CONFLICT' }),
    );
    expect(initial.get(key)).toEqual({});
  });

  it('rejects non-Map state and exposes typed core errors', () => {
    expect(() => applyPatchRecipe({}, { patches: [] })).toThrowError(HistoryCoreError);
  });
});
