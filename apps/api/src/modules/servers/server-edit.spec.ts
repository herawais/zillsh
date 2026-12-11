import { BadRequestException, ConflictException } from '@nestjs/common';
import { planServerEdit } from './server-edit.js';

const server = {
  name: 'web-1',
  host: 'web1.example.com',
  port: 22,
  sshUser: 'ubuntu',
  thisServer: false,
};

describe('editing a server', () => {
  it('renames without touching the connection or its trusted host key', () => {
    expect(planServerEdit(server, { name: '  web-2 ' }, false)).toEqual({
      fields: ['name'],
      changes: { name: 'web-2' },
    });
  });

  it('starts a new connection over: the host key is forgotten and the server is new', () => {
    const forgotten = { hostKey: null, scannedHostKey: null, status: 'new' };
    expect(planServerEdit(server, { host: 'web2.example.com' }, false)).toEqual(
      {
        fields: ['host'],
        changes: { host: 'web2.example.com', ...forgotten },
      },
    );
    expect(planServerEdit(server, { port: 2222 }, false)).toEqual({
      fields: ['SSH port'],
      changes: { port: 2222, ...forgotten },
    });
    expect(planServerEdit(server, { user: 'deploy' }, false)).toEqual({
      fields: ['SSH user'],
      changes: { sshUser: 'deploy', ...forgotten },
    });
  });

  it('names every changed field, never a value, and skips unchanged ones', () => {
    const edit = planServerEdit(
      server,
      { name: 'web-1', host: 'web2.example.com', port: 22, user: 'deploy' },
      false,
    );
    expect(edit.fields).toEqual(['host', 'SSH user']);
    expect(edit.changes).toMatchObject({
      host: 'web2.example.com',
      sshUser: 'deploy',
      hostKey: null,
      status: 'new',
    });
    expect(planServerEdit(server, {}, false)).toEqual({
      fields: [],
      changes: {},
    });
    const same = {
      name: 'web-1',
      host: 'web1.example.com',
      port: 22,
      user: 'ubuntu',
    };
    expect(planServerEdit(server, same, false).fields).toEqual([]);
  });

  it('refuses a blank name', () => {
    expect(() => planServerEdit(server, { name: '   ' }, false)).toThrow(
      BadRequestException,
    );
  });

  it('gives "This server" only its name', () => {
    const thisServer = { ...server, thisServer: true };
    expect(
      planServerEdit(thisServer, { name: 'zillsh' }, false).fields,
    ).toEqual(['name']);
    for (const input of [
      { host: 'elsewhere.example.com' },
      { port: 22 },
      { name: 'zillsh', user: 'ubuntu' },
    ])
      expect(() => planServerEdit(thisServer, input, false)).toThrow(
        /Only its name can change/,
      );
  });

  it('waits for the current run to finish', () => {
    expect(() => planServerEdit(server, { name: 'web-2' }, true)).toThrow(
      new ConflictException('Wait for the current run to finish.'),
    );
  });
});
