import { LoginThrottle } from './login-throttle.js';

describe('LoginThrottle', () => {
  it('blocks a key after the limit and frees it when the window passes', () => {
    let now = 0;
    const throttle = new LoginThrottle(3, 1000, () => now);
    for (let i = 0; i < 3; i++) {
      expect(throttle.blocked('a')).toBe(false);
      throttle.fail('a');
    }
    expect(throttle.blocked('a')).toBe(true);
    expect(throttle.blocked('b')).toBe(false);

    now = 1000;
    expect(throttle.blocked('a')).toBe(false);
  });

  it('forgets failures after a successful login', () => {
    const throttle = new LoginThrottle(1, 1000, () => 0);
    throttle.fail('a');
    throttle.reset('a');
    expect(throttle.blocked('a')).toBe(false);
  });
});
