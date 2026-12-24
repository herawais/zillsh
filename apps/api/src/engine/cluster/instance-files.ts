// The files an instance's pods read in a cluster: odoo.conf and its Nginx site.
// What a server gets instead: infra/ansible/roles/odoo_instance, its
// odoo.conf's lines (defaults/main.yml) and nginx.conf.j2. Change both together.
import { randomBytes } from 'node:crypto';
import type { OdooVersion } from '../../modules/instances/entities.js';
import { linesOf } from '../../modules/instances/settings-files.js';
import { CATCHER } from './mail-catcher.js';

/** The ports in Odoo's pods. The second serves websockets when Odoo runs prefork. */
export const HTTP_PORT = 8069;
export const GEVENT_PORT = 8072;
/** Nginx's, in its pods. */
export const SITE_PORT = 8080;

/** The instance's Postgres role, for good, as on a server. It owns every database it has. */
export const roleName = (instanceId: string) => `zill_${instanceId}`;

/**
 * What becomes of an instance's mail: `sent` in Production. Off it, `caught`
 * by the cluster's mail catcher, or `blocked` in a cluster that has none (an
 * older chart), where Odoo can't send any.
 */
export type Mail = 'sent' | 'caught' | 'blocked';

export interface OdooConf {
  text: string;
  /** Zillsh's own lines, for the dashboard: the database manager's password masked. */
  managed: string;
  /** With `workers` above 0, Odoo serves websockets on GEVENT_PORT. */
  prefork: boolean;
}

const WORKERS = /^workers[ \t]*=/;
const SERVER_WIDE = /^server_wide_modules[ \t]*=/;

/** Odoo's own server_wide_modules, for an instance whose text sets none. */
const SERVER_WIDE_DEFAULTS: Record<OdooVersion, string> = {
  '16.0': 'base,web',
  '17.0': 'base,web',
  '18.0': 'base,web',
  '19.0': 'base,rpc,web',
};

/**
 * odoo.conf: Zillsh's lines, then the instance's own, which were checked when
 * they were stored. Without the password of the database, which is in the
 * environment, and without `addons_path`, which the release brings, with
 * Zillsh's own modules first because of the login lines.
 */
export function odooConf(
  instanceId: string,
  {
    odooVersion,
    databaseHost,
    database,
    mail,
    loginKey,
    own,
  }: {
    odooVersion: OdooVersion;
    databaseHost: string;
    database: string;
    mail: Mail;
    /** The public key of Zillsh's login links. */
    loginKey: string;
    own: string;
  },
): OdooConf {
  const lines = linesOf(own);
  /** The value of the instance's own line of this key, which Zillsh writes in its place. */
  const ownValue = (key: RegExp) =>
    lines
      .find((line) => key.test(line))
      ?.replace(key, '')
      .trim();
  const ownWorkers = ownValue(WORKERS);
  const ownModules = ownValue(SERVER_WIDE);
  const workers = ownWorkers || '0';
  const modules = new Set([
    ...(ownModules || SERVER_WIDE_DEFAULTS[odooVersion])
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    'zillsh_login',
  ]);
  const rest = lines.filter(
    (line) => !WORKERS.test(line) && !SERVER_WIDE.test(line),
  );
  /** `shown`: for the dashboard, which has the instance's own lines below these. */
  const managed = (adminPassword: string, shown: boolean) =>
    [
      "; Managed by Zillsh: edit the instance's Odoo configuration in Zillsh.",
      '[options]',
      `db_host = ${databaseHost}`,
      `db_user = ${roleName(instanceId)}`,
      `db_name = ${database}`,
      `dbfilter = ^${database}$`,
      'list_db = False',
      `admin_passwd = ${adminPassword}`,
      'proxy_mode = True',
      ...(shown && ownWorkers !== undefined ? [] : [`workers = ${workers}`]),
      'http_interface = 0.0.0.0',
      `http_port = ${HTTP_PORT}`,
      `gevent_port = ${GEVENT_PORT}`,
      'data_dir = /data',
      "; Login links from Zillsh: zillsh_login checks them with Zillsh's public key.",
      ...(shown && ownModules !== undefined
        ? []
        : [`server_wide_modules = ${[...modules].join(',')}`]),
      `zillsh_login_public_key = ${loginKey}`,
      `zillsh_instance_id = ${instanceId}`,
      ...{
        sent: [],
        caught: [
          "; Mail goes to the cluster's mail catcher, tagged with the SMTP user.",
          `smtp_server = ${CATCHER.name}`,
          `smtp_port = ${CATCHER.port}`,
          `smtp_user = ${roleName(instanceId)}`,
        ],
        blocked: [
          '; Not production: Zillsh keeps this instance from sending any mail.',
        ],
      }[mail],
    ].join('\n');
  return {
    // Nobody uses the database manager, which is off: its password is only unguessable.
    text: `${managed(randomBytes(24).toString('hex'), false)}\n${
      rest.some((line) => line.trim())
        ? `; From the instance's configuration in Zillsh.\n${rest.join('\n')}\n`
        : ''
    }`,
    managed: managed('********', true),
    prefork: Number.parseInt(workers, 10) > 0,
  };
}

/** One domain of the site, of up to 20. */
export interface SiteDomain {
  name: string;
  /** It has its certificate: HTTP then sends a visitor to HTTPS. */
  https: boolean;
  /** Where it redirects, as `https://shop.example.com`; null when it serves Odoo. */
  redirectTo: string | null;
}

/**
 * The instance's site, for its Nginx pods: what nginx.conf.j2 serves on a
 * server. The certificates are the Ingress's, which sends HTTP and HTTPS
 * here alike and says which it was; it answers cert-manager's proofs itself,
 * before any redirect here. Nginx asks the DNS for Odoo's pods themselves,
 * gives up on one after 2 seconds and tries another (decision 0017, point 11).
 */
export function nginxSite(
  instanceId: string,
  {
    domains,
    odooHost,
    prefork,
    stopped,
  }: {
    domains: SiteDomain[];
    /** The full name of the Service that names Odoo's pods. */
    odooHost: string;
    prefork: boolean;
    stopped: boolean;
  },
): string {
  const upstream = (name: string, port: number) => `upstream ${name} {
    zone ${name} 64k;
    server ${odooHost}:${port} resolve;
}
`;
  const headers = `proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-For $zillsh_client;
        proxy_set_header X-Forwarded-Proto $zillsh_scheme;
        proxy_set_header X-Real-IP $zillsh_client;`;
  const serve = (
    toHttps: string,
  ) => `    client_max_body_size 128m; # Odoo's own upload limit
    proxy_read_timeout 720s;
    proxy_send_timeout 720s;
    proxy_connect_timeout 2s;
    proxy_next_upstream error timeout;
    proxy_next_upstream_tries 3;
    gzip on;
    gzip_types text/css text/plain text/xml application/xml application/json application/javascript;

    location /websocket {${toHttps}
        proxy_pass http://${prefork ? 'websocket' : 'odoo'};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        ${headers}
    }

    location / {${toHttps}
        proxy_pass http://odoo;
        proxy_redirect off;
        ${headers}
    }

    # A login link's token, in its query, stays out of both logs: the error log
    # quotes the request when Odoo doesn't answer.
    location = /zillsh/login {
        access_log off;
        error_log /dev/null emerg;${toHttps}
        proxy_pass http://odoo;
        proxy_redirect off;
        ${headers}
    }`;
  const redirect = (toHttps: string, to: string) => `    location / {${toHttps}
        return 301 ${to}$request_uri;
    }

    # A login link's token, in its query, stays out of the log.
    location = /zillsh/login {
        access_log off;${toHttps}
        return 301 ${to}$request_uri;
    }`;
  const stoppedPage = (
    toHttps: string,
  ) => `    # The instance is stopped. The page keeps the status 503; every method gets it.
    error_page 503 /zillsh-stopped.html;

    location = /zillsh-stopped.html {
        internal;
        root /opt/zillsh/www;
        try_files $uri =503;
    }

    location / {${toHttps}
        return 503;
    }

    # A login link's token, in its query, stays out of the log. Nginx logs a
    # request where it ends, so the page comes from a location that logs nothing.
    location = /zillsh/login {
        access_log off;${toHttps}
        error_page 503 @zillsh_login_stopped;
        return 503;
    }

    location @zillsh_login_stopped {
        access_log off;
        root /opt/zillsh/www;
        try_files /zillsh-stopped.html =503;
    }`;
  const server = ({ name, https, redirectTo }: SiteDomain) => {
    const toHttps = https
      ? `
        if ($zillsh_scheme = http) {
            return 301 https://$host$request_uri;
        }`
      : '';
    return `
server {
    listen ${SITE_PORT};
    server_name ${name};

    # Zillsh's DNS check, and Kubernetes's: this address reaches this instance.
    location = /.well-known/zillsh-check {
        access_log off;
        default_type text/plain;
        return 200 "${instanceId}";
    }

${
  stopped
    ? stoppedPage(toHttps)
    : redirectTo
      ? redirect(toHttps, redirectTo)
      : serve(toHttps)
}
}
`;
  };
  return `# Managed by Zillsh: the site of instance ${instanceId}.
# The Ingress is the only client: what it says of the visitor counts. Traefik
# calls a websocket's scheme ws or wss.
map $http_x_forwarded_proto $zillsh_scheme {
    default $scheme;
    "~*^(https|wss)" https;
}
map $http_x_forwarded_for $zillsh_client {
    default $http_x_forwarded_for;
    "" $remote_addr;
}
${stopped ? '' : upstream('odoo', HTTP_PORT) + (prefork ? upstream('websocket', GEVENT_PORT) : '')}${domains.map(server).join('')}`;
}

/**
 * Python runs this file as it starts, wherever it is on PYTHONPATH. In a
 * cluster without the mail catcher, an instance off production sends no mail:
 * not through odoo.conf, nor through a mail server its database names. Its
 * network policy closes the mail ports too, against code that goes around this.
 */
export const MAIL_GUARD = `import smtplib


def _refuse(self, *args, **kwargs):
    raise smtplib.SMTPException(
        "Zillsh sends no mail from this instance, because it is not marked Production"
    )


smtplib.SMTP.connect = _refuse
smtplib.LMTP.connect = _refuse
`;
