import { ownOrigin } from './own-origin.js';

describe('ownOrigin', () => {
  it('is true for the host the request was sent to, whatever the port and the scheme', () => {
    expect(ownOrigin('https://dash.example.test', 'dash.example.test')).toBe(
      true,
    );
    // A proxy in front that ends TLS, and one whose Host leaves the port out.
    expect(
      ownOrigin('https://dash.example.test', 'dash.example.test:3000'),
    ).toBe(true);
    expect(
      ownOrigin('http://dash.example.test:8443', 'dash.example.test'),
    ).toBe(true);
    // By IP address, version 4 and 6.
    expect(ownOrigin('http://203.0.113.5:3000', '203.0.113.5:3000')).toBe(true);
    expect(ownOrigin('http://[2001:db8::5]:3000', '[2001:db8::5]:3000')).toBe(
      true,
    );
    expect(ownOrigin('http://Dash.Example.test', 'DASH.example.test')).toBe(
      true,
    );
  });

  it('is false for any other host, a sibling and a look-alike included', () => {
    expect(ownOrigin('https://shop.example.test', 'dash.example.test')).toBe(
      false,
    );
    expect(ownOrigin('https://example.test', 'dash.example.test')).toBe(false);
    expect(
      ownOrigin('https://dash.example.test.evil.test', 'dash.example.test'),
    ).toBe(false);
    expect(
      ownOrigin('https://evil.test/dash.example.test', 'dash.example.test'),
    ).toBe(false);
  });

  it('is false for an Origin that is no address, and without a host to compare with', () => {
    expect(ownOrigin('null', 'dash.example.test')).toBe(false);
    expect(ownOrigin('', 'dash.example.test')).toBe(false);
    expect(ownOrigin('dash.example.test', 'dash.example.test')).toBe(false);
    expect(ownOrigin('https://dash.example.test', undefined)).toBe(false);
    expect(ownOrigin('https://dash.example.test', '')).toBe(false);
    expect(ownOrigin('file:///home', '')).toBe(false);
  });
});
