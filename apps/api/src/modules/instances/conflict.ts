import { ConflictException } from '@nestjs/common';
import type { ConflictCode } from './dto.js';

/** A 409 that says why in `code` (InstanceConflictDto), so the dashboard need not read its message. */
export const conflict = (code: ConflictCode, message: string) =>
  new ConflictException({ statusCode: 409, error: 'Conflict', message, code });
