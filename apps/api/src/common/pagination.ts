// Paginated lists: ?limit=&offset=&q=, with the full count in X-Total-Count.
// Bodies stay plain arrays, so clients that ignore the header keep working.
import { applyDecorators, type Type as Class } from '@nestjs/common';
import { ApiOkResponse, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';

export const TOTAL_COUNT = 'X-Total-Count';

export class PageQuery {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 100,
    default: 25,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Case-insensitive search for this text; what it searches is in the response description',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** A page's rows and how many match the query in all. */
export interface Page<T> {
  rows: T[];
  total: number;
}

/** TypeORM `take` and `skip` for the query, with the defaults applied. */
export const paging = (query: PageQuery) => ({
  take: query.limit ?? 25,
  skip: query.offset ?? 0,
});

/** An ILIKE pattern finding `q` anywhere, with `%`, `_` and `\` matching only themselves. */
export const contains = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/** Sets X-Total-Count and returns the rows as the body. */
export function sendPage<T>(res: Response, rows: T[], total: number): T[] {
  res.setHeader(TOTAL_COUNT, String(total));
  return rows;
}

/** The 200 response of a paginated list: an array, and X-Total-Count. */
export const ApiPage = (type: Class, description: string) =>
  applyDecorators(
    ApiOkResponse({
      type: [type],
      description,
      headers: {
        [TOTAL_COUNT]: {
          description:
            'How many rows match the query, ignoring limit and offset',
          schema: { type: 'integer', minimum: 0 },
        },
      },
    }),
  );
