import { isDeepStrictEqual } from 'node:util';
import { historyPatchSchemaV1, patchRecipeSchemaV1 } from '../contracts/history.js';
import { HistoryCoreError } from './errors.js';

function resourceKey(target) {
  return JSON.stringify([target.type, target.id]);
}

function owns(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function patchConflict(message, patch) {
  return new HistoryCoreError('PATCH_CONFLICT', message, {
    target: patch.target,
    path: patch.path,
  });
}

function matchesState(present, value, expected) {
  return (
    present === expected.present &&
    (!present || isDeepStrictEqual(value, expected.value))
  );
}

function assertRecipeState(resources) {
  if (!(resources instanceof Map)) {
    throw new HistoryCoreError('INVALID_STATE', 'Patch state must be a Map of typed resources');
  }
}

function assertResourceValue(value, target) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HistoryCoreError(
      'INVALID_STATE',
      'Property patches require a resource object',
      { target },
    );
  }
}

function applyOnePatch(resources, patch) {
  const key = resourceKey(patch.target);
  const present = resources.has(key);
  const current = resources.get(key);

  if (patch.scope === 'resource') {
    if (!matchesState(present, current, patch.before)) {
      throw patchConflict('Resource state no longer matches the patch precondition', patch);
    }

    const next = new Map(resources);
    if (patch.after.present) next.set(key, structuredClone(patch.after.value));
    else next.delete(key);
    return next;
  }

  if (!present) throw patchConflict('Target resource does not exist', patch);
  assertResourceValue(current, patch.target);

  let parent = current;
  for (const segment of patch.path.slice(0, -1)) {
    if (!owns(parent, segment) || !parent[segment] || typeof parent[segment] !== 'object') {
      throw patchConflict('Patch path parent does not exist', patch);
    }
    if (Array.isArray(parent[segment])) {
      throw patchConflict('Patch paths cannot traverse arrays', patch);
    }
    parent = parent[segment];
  }

  const leaf = patch.path.at(-1);
  const leafPresent = owns(parent, leaf);
  if (!matchesState(leafPresent, parent[leaf], patch.before)) {
    throw patchConflict('Property state no longer matches the patch precondition', patch);
  }

  const updatedResource = structuredClone(current);
  let updatedParent = updatedResource;
  for (const segment of patch.path.slice(0, -1)) updatedParent = updatedParent[segment];
  if (patch.after.present) updatedParent[leaf] = structuredClone(patch.after.value);
  else delete updatedParent[leaf];

  const next = new Map(resources);
  next.set(key, updatedResource);
  return next;
}

export function applyPatchRecipe(resources, inputRecipe) {
  assertRecipeState(resources);
  const recipe = patchRecipeSchemaV1.parse(inputRecipe);
  let next = resources;
  for (const patch of recipe.patches) next = applyOnePatch(next, patch);
  return next;
}

export function invertPatchRecipe(inputRecipe) {
  const recipe = patchRecipeSchemaV1.parse(inputRecipe);
  return patchRecipeSchemaV1.parse({
    patches: [...recipe.patches].reverse().map((patch) => ({
      ...patch,
      before: patch.after,
      after: patch.before,
    })),
  });
}

export function applyHistoryPatch(resources, inputPatch) {
  assertRecipeState(resources);
  const patch = historyPatchSchemaV1.parse(inputPatch);
  return applyOnePatch(resources, patch);
}
