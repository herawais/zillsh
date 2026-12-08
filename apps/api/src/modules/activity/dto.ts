import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { ACTIVITY_GROUPS, ACTIVITY_KINDS, type ActivityKind } from './kinds.js';

/** An activity id: a positive whole number, as a string. */
export const ACTIVITY_ID = /^\d{1,18}$/;

export class ActorDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}

export class ActivityDto {
  @ApiProperty({
    example: '42',
    description: "Grows with every row; also the live stream's event id",
  })
  id: string;

  @ApiProperty({ enum: ACTIVITY_KINDS }) kind: ActivityKind;

  @ApiProperty({ description: 'Short, built from names every member sees' })
  message: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A dashboard path',
  })
  link: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiProperty({ type: String, nullable: true }) branch: string | null;

  @ApiProperty({ type: String, nullable: true }) instanceId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Another instance the event touched, for example production for a staging build that copied its database',
  })
  relatedInstanceId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  serverId: string | null;

  @ApiProperty({
    type: ActorDto,
    nullable: true,
    description: 'Null for pushes, the schedule and alerts',
  })
  actor: ActorDto | null;

  @ApiProperty() createdAt: Date;
}

export class ActivityQueryDto extends PageQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description: "The project's rows and its server's rows",
  })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({
    example: 'a1b2c3d4',
    description:
      "The instance's rows, rows naming it as related, and its server's rows",
  })
  @IsOptional()
  @Matches(/^[a-z0-9]{8}$/, { message: 'instanceId is not an instance id' })
  instanceId?: string;

  @ApiPropertyOptional({
    example: '42',
    description:
      'Only rows older than this id, to load more. offset is ignored with it',
  })
  @IsOptional()
  @Matches(ACTIVITY_ID, { message: 'before must be an activity id' })
  before?: string;

  @ApiPropertyOptional({
    enum: [...ACTIVITY_GROUPS, ...ACTIVITY_KINDS],
    description:
      'One kind (`build.failed`) or a group, the part before the dot (`build`)',
  })
  @IsOptional()
  @IsIn([...ACTIVITY_GROUPS, ...ACTIVITY_KINDS], {
    message: 'kind is not an activity kind or group',
  })
  kind?: string;
}

export class EventsQueryDto {
  @ApiPropertyOptional({
    example: '42',
    description:
      'Replay the activity after this id. The Last-Event-ID header wins when both are sent',
  })
  @IsOptional()
  @Matches(ACTIVITY_ID, { message: 'after must be an activity id' })
  after?: string;
}
