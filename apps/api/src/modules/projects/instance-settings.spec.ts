import {
  catchesMail,
  describeError,
  MANAGED_OPTIONS,
  optionsToApply,
  sameSettings,
  settingsErrors,
} from './instance-settings.js';

const staging = { mailCatcher: true, applied: {} };
const production = { mailCatcher: false, applied: {} };
/** The errors for these options alone, on a stage that sends mail unless said otherwise. */
const optionErrors = (odooOptions: unknown, context = production) =>
  settingsErrors({ odooOptions, pythonPackages: [] }, context);
const packageErrors = (pythonPackages: unknown) =>
  settingsErrors({ odooOptions: {}, pythonPackages }, production);
const refusedOption = (name: string, value: unknown, context = production) =>
  optionErrors({ [name]: value }, context).map((e) => e.message);

describe('instance settings', () => {
  it('accepts empty settings, unknown options and real requirement lines', () => {
    expect(
      settingsErrors({ odooOptions: {}, pythonPackages: [] }, staging),
    ).toEqual([]);
    expect(
      settingsErrors(
        {
          odooOptions: {
            osv_memory_count_limit: '10',
            x_custom2: 'any text: with = signs, quotes " and é',
            smtp_server: 'smtp.example.test',
            long: 'x'.repeat(1024),
          },
          pythonPackages: [
            'phonenumbers==8.13.40',
            'requests[socks]>=2.31',
            'requests[socks, security] >= 2.31, <3 ; python_version >= "3.8" and sys_platform == \'linux\'',
            'num2words>=0.5,<0.6 ; python_version >= "3.8"',
            'zope.interface',
            'tabulate===0.9.0',
            'foo.zipper',
            'Babel',
            'x'.repeat(200),
          ],
        },
        production,
      ),
    ).toEqual([]);
  });

  it('refuses option names that are not lowercase letters, digits and _', () => {
    for (const name of [
      'Workers',
      '1workers',
      '_x',
      'db-name',
      'a b',
      'x\n',
      '',
    ])
      expect(refusedOption(name, '1')).toEqual([
        'is not an option name: lowercase letters, digits and _, starting with a letter',
      ]);
  });

  it('refuses every option Zillsh sets', () => {
    expect(MANAGED_OPTIONS).toHaveLength(22);
    for (const name of MANAGED_OPTIONS)
      expect(refusedOption(name, 'x')).toEqual(['is set by Zillsh']);
  });

  it('refuses values that are not one line of text without braces', () => {
    expect(refusedOption('x', 2)).toEqual(['must be text']);
    expect(refusedOption('x', null)).toEqual(['must be text']);
    expect(refusedOption('x', 'x'.repeat(1025))).toEqual([
      'must be at most 1024 characters',
    ]);
    for (const value of [
      '240\nadmin_passwd = x',
      'a\rb',
      'tab\there',
      'nul\u0000',
      'del\u007f',
      'c1\u0085',
      'c1\u009f',
      "{{ lookup('pipe', 'id') }}",
      '{% if true %}',
      'brace}',
      'lone \ud800 surrogate',
    ])
      expect(refusedOption('x', value)).toEqual([
        'must be one line, without control characters, { or }',
      ]);
    // A real pair is fine.
    expect(refusedOption('x', 'emoji \u{1f600}')).toEqual([]);
  });

  it('refuses smtp_* options while the stage catches mail, unless they are already applied as they are', () => {
    expect(refusedOption('smtp_server', 'smtp.example.test', staging)).toEqual([
      'can only be set in production: this stage catches mail',
    ]);
    expect(refusedOption('smtp_server', 'smtp.example.test')).toEqual([]);
    // Not smtp_*: allowed anywhere.
    expect(refusedOption('smtp', 'x', staging)).toEqual([]);
    expect(refusedOption('email_from', 'a@example.test', staging)).toEqual([]);
    // Kept from production: the same value may stay, a new one may not.
    const kept = {
      mailCatcher: true,
      applied: { smtp_server: 'smtp.example.test' },
    };
    expect(refusedOption('smtp_server', 'smtp.example.test', kept)).toEqual([]);
    expect(refusedOption('smtp_server', 'other.example.test', kept)).toEqual([
      'can only be set in production: this stage catches mail',
    ]);
    expect(refusedOption('smtp_port', '25', kept)).toEqual([
      'can only be set in production: this stage catches mail',
    ]);
  });

  it('checks the types of the options Odoo knows', () => {
    for (const name of [
      'workers',
      'max_cron_threads',
      'limit_time_cpu',
      'limit_time_real',
      'limit_request',
    ]) {
      for (const value of ['0', '2', '240', '65536'])
        expect(refusedOption(name, value)).toEqual([]);
      for (const value of ['abc', '-1', '1.5', ' 2', '2 ', '', '0x10'])
        expect(refusedOption(name, value)).toEqual([
          'must be a whole number of 0 or more',
        ]);
    }
    for (const name of ['limit_memory_soft', 'limit_memory_hard']) {
      expect(refusedOption(name, '2147483648')).toEqual([]);
      for (const value of ['2G', '2048MB', '-1', '1e9', ''])
        expect(refusedOption(name, value)).toEqual([
          'must be a whole number of bytes',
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
      expect(refusedOption('log_level', level)).toEqual([]);
    for (const level of ['INFO', 'warning', 'verbose', ''])
      expect(refusedOption('log_level', level)).toEqual([
        'must be one of info, debug_rpc, warn, test, critical, runbot, debug_sql, error, debug, debug_rpc_answer, notset',
      ]);
    for (const modules of [
      'base,web',
      'base, web, queue_job',
      'web,base,l10n_be',
    ])
      expect(refusedOption('server_wide_modules', modules)).toEqual([]);
    for (const modules of ['base', 'web,queue_job'])
      expect(refusedOption('server_wide_modules', modules)).toEqual([
        'must include base and web',
      ]);
    for (const modules of [
      '',
      'base,,web',
      'base,web,',
      'base;web',
      'base,web,a-b',
    ])
      expect(refusedOption('server_wide_modules', modules)).toEqual([
        'must be module names separated by commas',
      ]);
  });

  it('refuses package lists that are not lists of at most 50 lines', () => {
    expect(packageErrors('tabulate')).toEqual([
      {
        field: 'pythonPackages',
        message: 'must be a list of requirement lines',
      },
    ]);
    expect(packageErrors({ tabulate: '0.9.0' })).toEqual([
      {
        field: 'pythonPackages',
        message: 'must be a list of requirement lines',
      },
    ]);
    expect(
      packageErrors(Array.from({ length: 50 }, (_, i) => `p${i}`)),
    ).toEqual([]);
    expect(
      packageErrors(Array.from({ length: 51 }, (_, i) => `p${i}`)),
    ).toEqual([
      { field: 'pythonPackages', message: 'may hold at most 50 packages' },
    ]);
  });

  it('refuses pip options, references, paths, archives and anything else that is not a requirement line', () => {
    const pattern =
      'must be a package name with optional extras, versions and an environment marker: pip options, name @ url references, paths and archive files are refused';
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
      'x\n-e .',
      'x\n',
      ' x',
      '',
      'x (>=1.0)',
      'x=={{ 1 }}',
      'x ; os_name == "{{ 1 }}"',
      'Upper_ok-but space',
    ])
      expect(packageErrors([line]), line).toEqual([
        { field: 'pythonPackages', index: 0, message: pattern },
      ]);
    expect(packageErrors([3])).toEqual([
      { field: 'pythonPackages', index: 0, message: 'must be text' },
    ]);
    expect(packageErrors(['x'.repeat(201)])).toEqual([
      {
        field: 'pythonPackages',
        index: 0,
        message: 'must be at most 200 characters',
      },
    ]);
  });

  it('names the field and the line of every error, in order', () => {
    const errors = settingsErrors(
      {
        odooOptions: { workers: 'abc', db_name: 'x', fine: 'ok' },
        pythonPackages: ['tabulate==0.9.0', '-e .', 'ok', 'x @ y'],
      },
      production,
    );
    expect(errors).toEqual([
      {
        field: 'odooOptions',
        option: 'workers',
        message: 'must be a whole number of 0 or more',
      },
      { field: 'odooOptions', option: 'db_name', message: 'is set by Zillsh' },
      { field: 'pythonPackages', index: 1, message: expect.any(String) },
      { field: 'pythonPackages', index: 3, message: expect.any(String) },
    ]);
    expect(errors.map(describeError).slice(0, 3)).toEqual([
      'odooOptions.workers must be a whole number of 0 or more',
      'odooOptions.db_name is set by Zillsh',
      expect.stringMatching(/^pythonPackages\[1\] must be a package name/),
    ]);
    expect(optionErrors(['workers'])).toEqual([
      {
        field: 'odooOptions',
        message: 'must be an object of option names to values',
      },
    ]);
    expect(describeError({ field: 'odooOptions', message: 'm' })).toBe(
      'odooOptions m',
    );
  });

  it('tells which options a playbook gets, and when settings are the same', () => {
    expect(catchesMail('development')).toBe(true);
    expect(catchesMail('staging')).toBe(true);
    expect(catchesMail('production')).toBe(false);
    const options = {
      workers: '2',
      smtp_server: 's',
      smtp_port: '25',
      smtp: 'x',
    };
    expect(optionsToApply(options, false)).toEqual(options);
    expect(optionsToApply(options, true)).toEqual({ workers: '2', smtp: 'x' });

    const a = { odooOptions: { a: '1', b: '2' }, pythonPackages: ['x', 'y'] };
    expect(
      sameSettings(a, {
        odooOptions: { b: '2', a: '1' },
        pythonPackages: ['x', 'y'],
      }),
    ).toBe(true);
    expect(sameSettings(a, { ...a, odooOptions: { a: '1' } })).toBe(false);
    expect(sameSettings(a, { ...a, odooOptions: { a: '1', b: '3' } })).toBe(
      false,
    );
    expect(sameSettings(a, { ...a, odooOptions: { a: '1', c: '2' } })).toBe(
      false,
    );
    expect(sameSettings(a, { ...a, pythonPackages: ['y', 'x'] })).toBe(false);
    expect(sameSettings(a, { ...a, pythonPackages: ['x'] })).toBe(false);
  });
});
