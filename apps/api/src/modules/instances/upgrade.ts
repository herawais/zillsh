// An update's module upgrade: `none` restarts only, `all` runs `-u all`, a
// list runs `-u` on those modules (instance_deploy skips the ones not
// installed). Nothing is ever installed by an update.
import { registerDecorator, type ValidationOptions } from 'class-validator';
import type { Upgrade } from './entities.js';

/** A technical module name: letters, digits and `_`, as instance_deploy takes it. */
export const MODULE_NAME = /^[A-Za-z0-9_]{1,128}$/;
export const MAX_UPGRADE_MODULES = 200;

/** Why a value is not an upgrade choice, or null when it is one. */
export function upgradeProblem(value: unknown): string | null {
  if (value === 'none' || value === 'all') return null;
  if (!Array.isArray(value))
    return 'upgrade must be "none", "all" or a list of module names';
  if (value.length > MAX_UPGRADE_MODULES)
    return `upgrade lists at most ${MAX_UPGRADE_MODULES} modules`;
  if (!value.every((m) => typeof m === 'string' && MODULE_NAME.test(m)))
    return 'upgrade must list module names: letters, digits and _';
  return null;
}

/** A checked upgrade choice, normalised: no repeats, and an empty list upgrades nothing. */
export function toUpgrade(value: Upgrade | undefined, fallback: Upgrade) {
  if (value === undefined) return fallback;
  if (!Array.isArray(value)) return value;
  const modules = [...new Set(value)];
  return modules.length ? modules : 'none';
}

/** The class-validator rule for an `upgrade` field. */
export function IsUpgrade(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isUpgrade',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => upgradeProblem(value) === null,
        defaultMessage: (args) => upgradeProblem(args?.value) ?? '',
      },
    });
}
