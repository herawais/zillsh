// What editing a server changes, before anything is stored. A new host, SSH
// port or SSH user is a new connection: the host key trusted for the old one
// says nothing about it, so the server starts over as a new one (scan,
// confirm the fingerprint, bootstrap). "This server" takes its connection
// from the installer, so only its name changes.
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { EditServerDto } from './dto.js';
import type { Server } from './entities.js';

/** The fields an edit can change, as Activity names them. */
export type EditedField = 'name' | 'host' | 'SSH port' | 'SSH user';

export interface ServerEdit {
  /** What changed, in this order; empty when nothing did. */
  fields: EditedField[];
  /** The columns to write. */
  changes: Partial<
    Pick<
      Server,
      'name' | 'host' | 'port' | 'sshUser' | 'hostKey' | 'scannedHostKey'
    > & { status: 'new' }
  >;
}

/**
 * Checks an edit and works out what it writes. `busy`: a run of the server is
 * queued or running. The name's uniqueness in the team needs the database and
 * is checked by the caller.
 */
export function planServerEdit(
  server: Pick<Server, 'name' | 'host' | 'port' | 'sshUser' | 'thisServer'>,
  input: EditServerDto,
  busy: boolean,
): ServerEdit {
  if (
    server.thisServer &&
    (input.host !== undefined ||
      input.port !== undefined ||
      input.user !== undefined)
  )
    throw new BadRequestException(
      "This server's address, SSH port and SSH user come from Zillsh's installer. Only its name can change.",
    );
  if (busy) throw new ConflictException('Wait for the current run to finish.');

  const name = input.name?.trim();
  if (name === '') throw new BadRequestException('name must not be blank');

  const fields: EditedField[] = [];
  const changes: ServerEdit['changes'] = {};
  if (name !== undefined && name !== server.name) {
    fields.push('name');
    changes.name = name;
  }
  if (input.host !== undefined && input.host !== server.host) {
    fields.push('host');
    changes.host = input.host;
  }
  if (input.port !== undefined && input.port !== server.port) {
    fields.push('SSH port');
    changes.port = input.port;
  }
  if (input.user !== undefined && input.user !== server.sshUser) {
    fields.push('SSH user');
    changes.sshUser = input.user;
  }
  if (fields.some((field) => field !== 'name'))
    Object.assign(changes, {
      hostKey: null,
      scannedHostKey: null,
      status: 'new',
    });
  return { fields, changes };
}
