import {
  confForServer,
  describeProblem,
  linesOf,
  MANAGED_OPTIONS,
  maskConf,
  odooConfProblems,
  planSave,
  requirementsProblems,
  settingsProblems,
  versionsToPrune,
} from './settings-files.js';

const VALUE_RULE =
  'must be one line of at most 1024 characters, without control characters, { or }';
const CONTROL =
  'Control characters are not allowed, a lone carriage return included';
const REQUIREMENT_RULE =
  'Must be a package name with optional extras, versions and an environment marker (pip options, name @ url references, paths, archive files and comments after a package are refused)';

/** The problems of a one-line odoo.conf, as messages. */
const confLine = (line: string, mailCatcher = false) =>
  odooConfProblems(line, { mailCatcher }).map((p) => p.message);
const requirementLine = (line: string) =>
  requirementsProblems(line).map((p) => p.message);

describe('settings files', () => {
  describe('lines', () => {
    it('splits at line feeds only, a final one ending the last line', () => {
      expect(linesOf('')).toEqual([]);
      expect(linesOf('a')).toEqual(['a']);
      expect(linesOf('a\n')).toEqual(['a']);
      expect(linesOf('a\n\n')).toEqual(['a', '']);
      expect(linesOf('a\nb')).toEqual(['a', 'b']);
      expect(linesOf('\n')).toEqual(['']);
      expect(linesOf('a\rb')).toEqual(['a\rb']);
    });
  });

  describe('odoo.conf', () => {
    it('accepts options, comments, blank lines and unknown keys', () => {
      expect(odooConfProblems('')).toEqual([]);
      expect(
        odooConfProblems(
          [
            '; Two workers, so websockets go to the gevent port',
            'workers = 2',
            '',
            '   ',
            '\t',
            '# Longer requests for big reports',
            '  ; an indented comment',
            '\t# another, with a\ttab',
            'limit_time_real=240',
            'osv_memory_count_limit \t=\t 10',
            'x_custom2 = any text: with = signs, quotes " and é',
            'empty =',
            `long = ${'x'.repeat(1024)}`,
            'emoji = \u{1f600}',
            'smtp_server = smtp.example.test',
            'server_wide_modules = base,web,queue_job',
            'log_level = warn',
            'limit_memory_hard = 2684354560',
            '',
          ].join('\n'),
        ),
      ).toEqual([]);
    });

    it('refuses control characters in any line, tabs excepted, naming the line', () => {
      for (const line of [
        'workers = 2\r',
        '; a comment\rdb_name = x',
        'x = nul\u0000',
        '# del\u007f',
        'x = c1\u0085',
        'x = c1\u009f',
        'x = lone \ud800 surrogate',
        '\u000b',
      ])
        expect(
          odooConfProblems(`a = 1\n${line}`),
          JSON.stringify(line),
        ).toEqual([{ line: 2, message: CONTROL }]);
    });

    it('refuses indented options, section headers and lines that are not key = value', () => {
      expect(odooConfProblems(' workers = 2')).toEqual([
        {
          line: 1,
          message: 'An option must start at the beginning of the line',
        },
      ]);
      expect(confLine('\tworkers = 2')).toEqual([
        'An option must start at the beginning of the line',
      ]);
      for (const line of ['[options]', '[queue_job]', '[x'])
        expect(confLine(line)).toEqual([
          'Section headers are not allowed: Zillsh writes [options]',
        ]);
      for (const line of ['workers: 2', 'workers', 'just text'])
        expect(confLine(line)).toEqual([
          'Must be key = value, a comment or blank',
        ]);
    });

    it('refuses keys that are not lowercase letters, digits and _', () => {
      for (const key of [
        'Workers',
        '1workers',
        '_x',
        'db-name',
        'a b',
        'workers: 2 #',
        '',
      ])
        expect(confLine(`${key}= 1`), key).toEqual([
          'A key must be lowercase letters, digits and _, starting with a letter',
        ]);
    });

    it('refuses every option Zillsh manages, and smtp_* only while mail is caught', () => {
      expect(MANAGED_OPTIONS).toHaveLength(22);
      for (const key of MANAGED_OPTIONS)
        expect(odooConfProblems(`${key} = x`)).toEqual([
          { line: 1, key, message: `${key} is managed by Zillsh` },
        ]);
      expect(odooConfProblems('workers = 2')).toEqual([]);
      expect(confLine('smtp_server = smtp.example.test', true)).toEqual([
        'smtp_server is managed by Zillsh while mail goes to the mail catcher',
      ]);
      expect(confLine('smtp_server = smtp.example.test')).toEqual([]);
      // Not smtp_*: allowed anywhere.
      expect(confLine('smtp = x', true)).toEqual([]);
      expect(confLine('email_from = a@example.test', true)).toEqual([]);
      // The default, as saving checks: smtp_* lines are stored.
      expect(settingsProblems('odoo_conf', 'smtp_password = x')).toEqual([]);
    });

    it('refuses a key set twice, naming the first line', () => {
      expect(
        odooConfProblems('workers = 2\n; again\nworkers = 3\nworkers=4'),
      ).toEqual([
        {
          line: 3,
          key: 'workers',
          message: 'workers is already set on line 1',
        },
        {
          line: 4,
          key: 'workers',
          message: 'workers is already set on line 1',
        },
      ]);
    });

    it('refuses values that are not one line of text without braces', () => {
      expect(confLine(`x = ${'x'.repeat(1025)}`)).toEqual([
        `The value of x ${VALUE_RULE}`,
      ]);
      // Spaces around the value do not count.
      expect(confLine(`x =   ${'x'.repeat(1024)}  `)).toEqual([]);
      for (const value of [
        'tab\there',
        "{{ lookup('pipe', 'id') }}",
        '{% if true %}',
        'brace}',
        '{',
      ])
        expect(odooConfProblems(`x = ${value}`), value).toEqual([
          { line: 1, key: 'x', message: `The value of x ${VALUE_RULE}` },
        ]);
    });

    it('refuses more than 64 KB, and checks the lines too', () => {
      const big = `x = ${'a'.repeat(1000)}\n`;
      const lines = Array.from(
        { length: 66 },
        (_, i) => `k${i} = ${'a'.repeat(1000)}`,
      );
      expect(odooConfProblems(lines.join('\n'))).toEqual([
        { line: null, message: 'odoo.conf must be at most 64 KB' },
      ]);
      // Bytes, not characters: é is two.
      const accents = Array.from(
        { length: 33 },
        (_, i) => `k${i} = ${'é'.repeat(1000)}`,
      ).join('\n');
      expect(accents.length).toBeLessThan(64 * 1024);
      expect(odooConfProblems(accents)).toEqual([
        { line: null, message: 'odoo.conf must be at most 64 KB' },
      ]);
      expect(
        odooConfProblems(`${big}db_name = x\n${'; é\n'.repeat(13_200)}`),
      ).toEqual([
        { line: null, message: 'odoo.conf must be at most 64 KB' },
        { line: 2, key: 'db_name', message: 'db_name is managed by Zillsh' },
      ]);
    });

    it('checks the types of the options Odoo knows (T-061)', () => {
      for (const key of [
        'workers',
        'max_cron_threads',
        'limit_time_cpu',
        'limit_time_real',
        'limit_request',
      ]) {
        for (const value of ['0', '2', '240', '65536'])
          expect(confLine(`${key} = ${value}`)).toEqual([]);
        for (const value of ['abc', '-1', '1.5', '', '0x10', '2 x'])
          expect(odooConfProblems(`${key} = ${value}`), value).toEqual([
            {
              line: 1,
              key,
              message: `${key} must be a whole number of 0 or more`,
            },
          ]);
      }
      for (const key of ['limit_memory_soft', 'limit_memory_hard']) {
        expect(confLine(`${key} = 2147483648`)).toEqual([]);
        for (const value of ['2G', '2048MB', '-1', '1e9', ''])
          expect(confLine(`${key} = ${value}`)).toEqual([
            `${key} must be a whole number of bytes`,
          ]);
      }
      for (const level of [
        'info',
        'warn',
        'error',
        'critical',
        'debug',
        'debug_sql',
        'debug_rpc',
        'debug_rpc_answer',
        'test',
        'runbot',
        'notset',
      ])
        expect(confLine(`log_level = ${level}`)).toEqual([]);
      for (const level of ['INFO', 'warning', 'verbose', ''])
        expect(confLine(`log_level = ${level}`)).toEqual([
          'log_level must be one of info, debug_rpc, warn, test, critical, runbot, debug_sql, error, debug, debug_rpc_answer, notset',
        ]);
      for (const modules of [
        'base,web',
        'base, web, queue_job',
        'web,base,l10n_be',
      ])
        expect(confLine(`server_wide_modules = ${modules}`)).toEqual([]);
      for (const modules of ['base', 'web,queue_job'])
        expect(confLine(`server_wide_modules = ${modules}`)).toEqual([
          'server_wide_modules must include base and web',
        ]);
      for (const modules of [
        '',
        'base,,web',
        'base,web,',
        'base;web',
        'base,web,a-b',
      ])
        expect(confLine(`server_wide_modules = ${modules}`)).toEqual([
          'server_wide_modules must be module names separated by commas',
        ]);
    });

    it('names the line and key of every problem, in order, never a value', () => {
      const problems = odooConfProblems(
        [
          '; fine',
          'workers = abc',
          'db_name = secret-db',
          'smtp_password = hunter2',
          '  indented = x',
          'x = {{ hunter2 }}',
        ].join('\n'),
      );
      expect(problems).toEqual([
        {
          line: 2,
          key: 'workers',
          message: 'workers must be a whole number of 0 or more',
        },
        { line: 3, key: 'db_name', message: 'db_name is managed by Zillsh' },
        {
          line: 5,
          message: 'An option must start at the beginning of the line',
        },
        { line: 6, key: 'x', message: `The value of x ${VALUE_RULE}` },
      ]);
      expect(JSON.stringify(problems)).not.toMatch(/abc|secret-db|hunter2/);
      expect(problems.map(describeProblem)[0]).toBe(
        'Line 2: workers must be a whole number of 0 or more',
      );
      expect(
        describeProblem({
          line: null,
          message: 'odoo.conf must be at most 64 KB',
        }),
      ).toBe('odoo.conf must be at most 64 KB');
    });

    it('gives the first 100 problems, then how many more', () => {
      const problems = odooConfProblems('db_name = x\n'.repeat(103));
      expect(problems).toHaveLength(101);
      expect(problems[99]).toMatchObject({ line: 100 });
      expect(problems[100]).toEqual({ line: null, message: '3 more problems' });
    });
  });

  describe('requirements.txt', () => {
    it('accepts requirement lines, comments and blank lines', () => {
      expect(requirementsProblems('')).toEqual([]);
      expect(
        requirementsProblems(
          [
            '# For the reports',
            'phonenumbers==8.13.40',
            '',
            '  # indented comment',
            '\t',
            'requests[socks]>=2.31',
            'requests[socks, security] >= 2.31, <3 ; python_version >= "3.8" and sys_platform == \'linux\'',
            'num2words>=0.5,<0.6 ; python_version >= "3.8"',
            'zope.interface',
            'tabulate===0.9.0',
            'foo.zipper',
            'Babel',
            'x'.repeat(200),
            '',
          ].join('\n'),
        ),
      ).toEqual([]);
    });

    it('refuses pip options, references, paths, archives and anything else that is not a requirement line', () => {
      for (const line of [
        '-e .',
        '--index-url=https://example.test/simple',
        '-r other.txt',
        'x @ https://example.com/x.tar.gz',
        'git+https://example.com/x.git',
        'https://example.com/x.whl',
        './x',
        '/tmp/x',
        'x/y',
        'foo.whl',
        'foo-1.0.TAR.GZ',
        'foo.zip',
        'foo.tar.bz2',
        'foo.Tgz==1',
        'x==1 # c',
        'x==${HOME}',
        'x\\',
        ' x',
        'x (>=1.0)',
        'x=={{ 1 }}',
        'x ; os_name == "{{ 1 }}"',
        'Upper_ok-but space',
        'x==1\t',
      ])
        expect(requirementsProblems(`ok\n${line}`), line).toEqual([
          { line: 2, message: REQUIREMENT_RULE },
        ]);
      expect(requirementLine('x'.repeat(201))).toEqual([
        'A requirement line must be at most 200 characters',
      ]);
    });

    it('refuses control characters in any line', () => {
      for (const line of ['x\r', '# c\r-e .', 'x\u0000', '# \u0085'])
        expect(requirementsProblems(line), JSON.stringify(line)).toEqual([
          { line: 1, message: CONTROL },
        ]);
    });

    it('takes at most 100 requirement lines; comments and blank lines do not count', () => {
      const lines = (n: number) =>
        Array.from({ length: n }, (_, i) => `p${i}\n# c\n`).join('');
      expect(requirementsProblems(lines(100))).toEqual([]);
      expect(requirementsProblems(lines(101))).toEqual([
        {
          line: null,
          message:
            'requirements.txt may hold at most 100 requirement lines, not 101',
        },
      ]);
      expect(
        requirementsProblems('# c\n'.repeat(17_000)).map((p) => p.message),
      ).toEqual(['requirements.txt must be at most 64 KB']);
    });

    it('never repeats a requirement line in a problem', () => {
      const problems = requirementsProblems(
        'tabulate==0.9.0\n--extra-index-url=https://user:hunter2@example.test\n',
      );
      expect(problems).toEqual([{ line: 2, message: REQUIREMENT_RULE }]);
      expect(settingsProblems('requirements', 'x @ y')).toHaveLength(1);
    });
  });

  describe('the odoo.conf a run gets', () => {
    const text = [
      '; Mail',
      'smtp_server = smtp.example.test',
      'smtp_password=hunter2',
      'smtp = kept',
      'workers = 2',
      '# smtp_port = 25 (a comment stays)',
      '',
    ].join('\n');

    it('leaves out smtp_* lines while mail is caught, so the playbook takes it', () => {
      expect(odooConfProblems(text, { mailCatcher: true })).toHaveLength(2);
      const caught = confForServer(text, true);
      expect(caught).toBe(
        '; Mail\nsmtp = kept\nworkers = 2\n# smtp_port = 25 (a comment stays)\n',
      );
      expect(odooConfProblems(caught, { mailCatcher: true })).toEqual([]);
    });

    it('passes the text as stored in production', () => {
      expect(confForServer(text, false)).toBe(text);
      expect(confForServer('', true)).toBe('');
    });
  });

  describe('the mask', () => {
    it('masks every value whose key contains pass, secret, token or key, whatever the case', () => {
      expect(
        maskConf(
          [
            'smtp_password = x',
            'smtp_user = odoo',
            'api_KEY=abc',
            'my_secret =   s3',
            'token_x\t=\ty',
            'keyboard = qwerty',
            'workers = 2',
            'passkey =',
            '; smtp_password = old',
            '#token=t',
            '; a plain comment',
            '',
          ].join('\n'),
        ),
      ).toBe(
        [
          'smtp_password = ********',
          'smtp_user = odoo',
          'api_KEY=********',
          'my_secret =   ********',
          'token_x\t=\t********',
          'keyboard = ********',
          'workers = 2',
          'passkey =********',
          '; smtp_password = ********',
          '#token=********',
          '; a plain comment',
          '',
        ].join('\n'),
      );
      // Zillsh's own lines arrive masked; masking again changes nothing.
      expect(maskConf('admin_passwd = ********\ndb_name = zill_x')).toBe(
        'admin_passwd = ********\ndb_name = zill_x',
      );
    });
  });

  describe('saving', () => {
    const current = { id: 'v1', text: 'workers = 2\n' };

    it('is stale unless basedOn is the applied version, null before the first', () => {
      expect(
        planSave({ text: 'workers = 3\n', basedOn: 'v0' }, current, false),
      ).toBe('stale');
      expect(
        planSave({ text: 'workers = 3\n', basedOn: null }, current, false),
      ).toBe('stale');
      expect(planSave({ text: 'x = 1', basedOn: 'v1' }, null, false)).toBe(
        'stale',
      );
      expect(planSave({ text: 'x = 1', basedOn: null }, null, false)).toBe(
        'save',
      );
      // Stale wins over busy: the editor reloads, then sees the run.
      expect(planSave({ text: 'x', basedOn: 'v0' }, current, true)).toBe(
        'stale',
      );
    });

    it('waits while a run is active, and needs no run for unchanged text', () => {
      expect(
        planSave({ text: 'workers = 3\n', basedOn: 'v1' }, current, true),
      ).toBe('busy');
      expect(
        planSave({ text: 'workers = 2\n', basedOn: 'v1' }, current, false),
      ).toBe('unchanged');
      expect(planSave({ text: '', basedOn: null }, null, false)).toBe(
        'unchanged',
      );
      expect(
        planSave({ text: 'workers = 3\n', basedOn: 'v1' }, current, false),
      ).toBe('save');
    });
  });

  describe('pruning', () => {
    const versions = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `v${String(i).padStart(2, '0')}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      }));

    it('keeps the 50 newest', () => {
      expect(versionsToPrune(versions(50), ['v49'])).toEqual([]);
      expect(versionsToPrune(versions(51), ['v50'])).toEqual(['v00']);
      expect(versionsToPrune(versions(53), [])).toEqual(['v00', 'v01', 'v02']);
    });

    it('always keeps the applied version, however old', () => {
      const pruned = versionsToPrune(versions(51), ['v00', 'v50']);
      expect(pruned).toEqual(['v01']);
      expect(51 - pruned.length).toBe(50);
      // An id that is not among the versions keeps nothing extra.
      expect(versionsToPrune(versions(51), ['gone'])).toEqual(['v00']);
    });
  });
});
