// Reading and writing settings versions, shared by the settings endpoints and
// the engine's update and configure jobs. odoo.conf's text is encrypted with
// SecretBox at rest; requirements.txt is plain.
import type { EntityManager } from 'typeorm';
import type { SecretBox } from '../secrets/secret-box.js';
import { type SettingsKind, SettingsVersion } from './entities.js';
import { confForServer } from './settings-files.js';

/** The latest applied version of one file: the current file. Null before the first. */
export const appliedVersion = (
  manager: EntityManager,
  instanceId: string,
  kind: SettingsKind,
) =>
  manager.findOne(SettingsVersion, {
    where: { instanceId, kind, status: 'applied' },
    order: { createdAt: 'DESC', id: 'DESC' },
  });

/** Both current files of an instance. */
export const appliedVersions = async (
  manager: EntityManager,
  instanceId: string,
) => ({
  odoo_conf: await appliedVersion(manager, instanceId, 'odoo_conf'),
  requirements: await appliedVersion(manager, instanceId, 'requirements'),
});

/** A version's text, decrypted. */
export const textOf = (
  version: Pick<SettingsVersion, 'kind' | 'text'>,
  secrets: SecretBox,
) =>
  version.kind === 'odoo_conf' ? secrets.decrypt(version.text) : version.text;

/** The text as stored. */
export const storedText = (
  kind: SettingsKind,
  text: string,
  secrets: SecretBox,
) => (kind === 'odoo_conf' ? secrets.encrypt(text) : text);

/**
 * What a run passes as zill_odoo_conf and zill_requirements: these versions'
 * texts, "" for none, and odoo.conf without its smtp_* lines while mail is
 * caught (the playbook refuses them then; they stay stored).
 */
export function runTexts(
  versions: Record<SettingsKind, SettingsVersion | null>,
  secrets: SecretBox,
  mailCatcher: boolean,
) {
  const text = (kind: SettingsKind) => {
    const version = versions[kind];
    return version ? textOf(version, secrets) : '';
  };
  return {
    zill_odoo_conf: confForServer(text('odoo_conf'), mailCatcher),
    zill_requirements: text('requirements'),
  };
}
