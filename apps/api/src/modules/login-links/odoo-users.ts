// An instance's active Odoo users, for login links (decision 0012, M22): the
// one read-only command, and its parser. Pure, so the rules are unit-tested.
//
// From Odoo's own sources, 16.0 to 19.0: res_users has login, active, share
// and partner_id (the name is the partner's). share is stored, and true for
// every user outside base.group_user, implied groups included: internal users
// have it false; portal and public users true. Public users (base.public_user,
// and the ones website adds) are inactive and in base.group_public; the system
// user is id 1 (base.user_root), and templates are inactive. 19.0 keeps only
// explicitly given groups in res_groups_users_rel (group_ids; implied ones
// are computed), so membership is read there only for base.group_public,
// which public users are given explicitly in every version.

/** The most users listed. Internal ones are kept first when there are more. */
export const USERS_MAX = 1000;

export type OdooUserKind = 'internal' | 'portal';

export interface OdooUser {
  login: string;
  name: string;
  kind: OdooUserKind;
}

const INSTANCE_ID = /^[a-z0-9]{8}$/;

const xmlid = (model: string, name: string, id: string) =>
  `SELECT 1 FROM ir_model_data d WHERE d.model = '${model}' AND d.module = 'base' AND d.name = '${name}' AND d.res_id = ${id}`;

/**
 * Postgres writes the list as JSON, so a name or login may hold any
 * character, and base64 of its UTF-8 bytes, so psql's client encoding and
 * output format can't change a byte. At most USERS_MAX + 1 rows, admin and
 * internal users first: one more than the cap says the list was cut.
 */
export const USERS_QUERY = `WITH listed AS (
  SELECT u.login, coalesce(p.name, '') AS name, coalesce(u.share, false) AS share,
    EXISTS (${xmlid('res.users', 'user_admin', 'u.id')}) AS admin
  FROM res_users u LEFT JOIN res_partner p ON p.id = u.partner_id
  WHERE u.active AND u.id <> 1
    AND NOT EXISTS (${xmlid('res.users', 'public_user', 'u.id')})
    AND NOT EXISTS (SELECT 1 FROM res_groups_users_rel r
                    WHERE r.uid = u.id AND EXISTS (${xmlid('res.groups', 'group_public', 'r.gid')}))
), ranked AS (
  SELECT *, row_number() OVER (ORDER BY login = 'admin' DESC, admin DESC, share, lower(name), login) AS n
  FROM listed
)
SELECT encode(convert_to(coalesce(json_agg(json_build_object(
  'login', login, 'name', name, 'share', share, 'admin', admin) ORDER BY n)::text, '[]'), 'UTF8'), 'base64')
FROM ranked WHERE n <= ${USERS_MAX + 1}`;

const psql = (...options: string[]) => [
  'psql',
  '-X',
  '-q',
  '-t',
  '-A',
  '-v',
  'ON_ERROR_STOP=1',
  ...options,
  '-c',
  USERS_QUERY,
];

/** The same in one of the instance's pods, whose environment names the database (InstancePods.run). */
export const podUsersCommand = psql();

/** psql as the instance's own role, over peer authentication, as the size reading does. */
export function odooUsersCommand(instanceId: string): string[] {
  if (!INSTANCE_ID.test(instanceId)) throw new Error('Not an instance id');
  const role = `zill_${instanceId}`;
  return ['sudo', '-n', '-u', role, ...psql('-d', role)];
}

interface Row {
  login: string;
  name: string;
  share: boolean;
  /** base.user_admin, Odoo's admin whatever its login is now. */
  admin: boolean;
}

/**
 * The command's output as users: `admin` first, or when no user has that
 * login the user that was created as admin (base.user_admin, id 2), then by
 * name, ignoring case, then by login. Null when the output isn't the list.
 */
export function parseOdooUsers(
  stdout: string,
): { users: OdooUser[]; truncated: boolean } | null {
  let rows: unknown;
  try {
    rows = JSON.parse(
      Buffer.from(stdout.replace(/\s+/g, ''), 'base64').toString('utf8'),
    );
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const valid = rows.filter(
    (r): r is Row =>
      typeof r === 'object' &&
      r !== null &&
      typeof (r as Row).login === 'string' &&
      (r as Row).login !== '' &&
      typeof (r as Row).name === 'string',
  );
  const truncated = valid.length > USERS_MAX;
  const kept = valid.slice(0, USERS_MAX);
  const first = (r: Row) =>
    kept.some((k) => k.login === 'admin') ? r.login === 'admin' : r.admin;
  const byName = (a: Row, b: Row) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
    (a.login < b.login ? -1 : a.login > b.login ? 1 : 0);
  return {
    users: kept
      .sort((a, b) => Number(first(b)) - Number(first(a)) || byName(a, b))
      .map((r) => ({
        login: r.login,
        name: r.name,
        kind: r.share === true ? 'portal' : 'internal',
      })),
    truncated,
  };
}
