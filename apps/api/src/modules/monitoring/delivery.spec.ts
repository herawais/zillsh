import { checkWebhookTarget, isPrivateAddress } from './delivery.js';

describe('webhook targets', () => {
  it('recognises private, loopback and link-local addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.1',
      '172.16.0.1',
      '172.31.255.255',
      '169.254.169.254',
      '::1',
      'fd00::1',
      'fe80::1',
      '0.0.0.0',
      '100.64.0.1',
    ])
      expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111'])
      expect(isPrivateAddress(ip)).toBe(false);
  });

  it('in production, needs HTTPS and refuses private addresses', async () => {
    await expect(
      checkWebhookTarget('http://hooks.example.com/x', true),
    ).rejects.toThrow('HTTPS');
    await expect(
      checkWebhookTarget('https://127.0.0.1/x', true),
    ).rejects.toThrow('private');
    await expect(
      checkWebhookTarget('https://169.254.169.254/latest', true),
    ).rejects.toThrow('private');
    await expect(checkWebhookTarget('https://[::1]/x', true)).rejects.toThrow(
      'private',
    );
    await expect(
      checkWebhookTarget('https://8.8.8.8/x', true),
    ).resolves.toBeUndefined();
  });

  it('in development, allows local test receivers', async () => {
    await expect(
      checkWebhookTarget('http://127.0.0.1:9999/hook', false),
    ).resolves.toBeUndefined();
  });
});
