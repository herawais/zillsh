import type { InstanceStatus } from '../instances/entities.js';
import { loginReadyAfter, loginRefusal, NOT_READY } from './rules.js';

const ready = {
  status: 'running' as InstanceStatus,
  currentUpdateId: 'update-1',
  loginReady: true,
};

describe('when an instance takes login links', () => {
  it('takes them once running with the login lines', () => {
    expect(loginRefusal(ready, false)).toBeNull();
    // A failed restore or removal leaves it failed: login_ready says the rest.
    expect(loginRefusal({ ...ready, status: 'failed' }, false)).toBeNull();
  });

  it('refuses each case with its code and sentence', () => {
    expect(loginRefusal({ ...ready, status: 'removing' }, false)).toEqual({
      code: 'removing',
      message: 'This instance is being removed',
    });
    expect(
      loginRefusal(
        { ...ready, status: 'creating', currentUpdateId: null },
        true,
      ),
    ).toEqual({
      code: 'no_database',
      message:
        'This instance has no database yet: log in once an update created it',
    });
    expect(loginRefusal({ ...ready, status: 'stopped' }, false)).toEqual({
      code: 'stopped',
      message: 'Start the instance first',
    });
    expect(loginRefusal(ready, true)).toEqual({
      code: 'busy',
      message:
        'Odoo is restarting for a run on this instance: log in once it finishes',
    });
    expect(loginRefusal({ ...ready, loginReady: false }, false)).toEqual({
      code: 'not_ready',
      message: "Available after the instance's next deploy or restart",
    });
    expect(NOT_READY).toBe(
      "Available after the instance's next deploy or restart",
    );
  });

  it('names what to do first: removal, database, Start, the run, then a restart', () => {
    const none = {
      status: 'removing' as InstanceStatus,
      currentUpdateId: null,
      loginReady: false,
    };
    expect(loginRefusal(none, true)?.code).toBe('removing');
    expect(loginRefusal({ ...none, status: 'stopped' }, true)?.code).toBe(
      'no_database',
    );
    expect(
      loginRefusal(
        { status: 'stopped', currentUpdateId: 'u', loginReady: false },
        true,
      )?.code,
    ).toBe('stopped');
    expect(loginRefusal({ ...ready, loginReady: false }, true)?.code).toBe(
      'busy',
    );
  });
});

describe('what a run leaves of login_ready', () => {
  const ok = (loginReady?: unknown) => ({
    ok: true,
    result: { login_ready: loginReady },
  });

  it("takes a successful deploy's or configure's result, true only when it says true", () => {
    expect(loginReadyAfter(ok(true))).toBe(true);
    expect(loginReadyAfter(ok(false))).toBe(false);
    expect(loginReadyAfter(ok())).toBe(false);
    expect(loginReadyAfter(ok('true'))).toBe(false);
    expect(loginReadyAfter({ ok: true })).toBe(false);
  });

  it('is left after a failure, which leaves or puts back the previous odoo.conf', () => {
    expect(loginReadyAfter({ ok: false })).toBeNull();
  });
});
