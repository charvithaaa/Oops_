import {
  historyCommandRequestSchemaV1,
  registeredCommandPlanSchemaV1,
} from '../contracts/history.js';
import { HistoryCoreError } from './errors.js';

function commandKey({ domain, type, version }) {
  return JSON.stringify([domain, type, version]);
}

function sameCommand(left, right) {
  return left.domain === right.domain && left.type === right.type && left.version === right.version;
}

export class CommandRegistry {
  #commands = new Map();

  register(definition) {
    if (
      !definition ||
      typeof definition.domain !== 'string' ||
      typeof definition.type !== 'string' ||
      !Number.isInteger(definition.version) ||
      !definition.payloadSchema ||
      typeof definition.payloadSchema.parse !== 'function' ||
      typeof definition.plan !== 'function'
    ) {
      throw new HistoryCoreError(
        'INVALID_COMMAND_DEFINITION',
        'A command registration needs a domain, type, version, payload schema, and planner',
      );
    }

    const identity = {
      domain: definition.domain,
      type: definition.type,
      version: definition.version,
    };
    const key = commandKey(identity);
    if (this.#commands.has(key)) {
      throw new HistoryCoreError('DUPLICATE_COMMAND', 'This command version is already registered', identity);
    }
    this.#commands.set(key, Object.freeze({ ...definition, ...identity }));
    return this;
  }

  async plan(inputRequest, context = {}) {
    const request = historyCommandRequestSchemaV1.parse(inputRequest);
    const registration = this.#commands.get(commandKey(request.command));
    if (!registration) {
      throw new HistoryCoreError('UNKNOWN_COMMAND', 'No handler is registered for this command version', {
        command: request.command,
      });
    }

    const payload = registration.payloadSchema.parse(request.payload);
    const rawPlan = await registration.plan({
      ...context,
      workspaceId: request.workspaceId,
      expectedRevision: request.expectedRevision,
      payload,
    });
    const plan = registeredCommandPlanSchemaV1.parse(rawPlan);
    if (!sameCommand(plan.command, registration)) {
      throw new HistoryCoreError(
        'COMMAND_IDENTITY_MISMATCH',
        'The command planner returned a plan for a different command',
        { registered: request.command, planned: plan.command },
      );
    }
    return plan;
  }
}
