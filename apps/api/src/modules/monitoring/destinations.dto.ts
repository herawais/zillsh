import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import type { DestinationType } from './entities.js';
import { EVENT_CHOICES, type EventChoice } from './events.js';

const TYPES: DestinationType[] = ['slack', 'webhook'];

export class CreateDestinationDto {
  @ApiProperty({ minLength: 1, maxLength: 60, example: '#prod-alerts' })
  @IsString()
  @Length(1, 60)
  @Matches(/\S/, { message: 'name must not be blank' })
  name: string;

  @ApiProperty({
    enum: TYPES,
    description:
      "`slack`: Slack's incoming-webhook format, which Mattermost, Rocket.Chat and Discord's `/slack` URLs read too. `webhook`: Zillsh's JSON, signed",
  })
  @IsIn(TYPES)
  type: DestinationType;

  @ApiProperty({
    maxLength: 500,
    example: 'https://hooks.slack.com/services/T000/B000/XXXX',
    description:
      'Checked against the target rules, then stored encrypted and never returned: `urlHint` shows it',
  })
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\/[^\s]+$/, { message: 'url must be an http(s) URL' })
  url: string;

  @ApiProperty({
    enum: EVENT_CHOICES,
    isArray: true,
    description:
      'The kinds it takes; `server_problems` takes the three server problems and their recoveries. Not empty',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(EVENT_CHOICES, { each: true })
  events: EventChoice[];

  @ApiPropertyOptional({
    default: false,
    description:
      'Events about an instance pass only if it has Production on. Server events always pass',
  })
  @IsOptional()
  @IsBoolean()
  productionOnly?: boolean;
}

/** An edit: any field but the type. A URL left out stays as it is, and so does the secret. */
export class UpdateDestinationDto extends PartialType(
  OmitType(CreateDestinationDto, ['type']),
) {}

export class DestinationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: TYPES }) type: DestinationType;
  @ApiProperty({
    example: 'https://hooks.slack.com/…/x9Qa',
    description:
      'Shown in place of the URL: scheme, host and its last 4 characters',
  })
  urlHint: string;
  @ApiProperty({ enum: EVENT_CHOICES, isArray: true }) events: EventChoice[];
  @ApiProperty() productionOnly: boolean;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When a delivery or a test last succeeded',
  })
  lastSuccessAt: Date | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      'When a delivery last failed after all its retries, or a test failed. A later success does not clear it',
  })
  lastFailureAt: Date | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Answered 404',
    description: 'Why the last failure failed, in a few words',
  })
  lastError: string | null;
  @ApiProperty() createdAt: Date;
}

export class CreatedDestinationDto extends DestinationDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      '`webhook` only: verify X-Zill-Signature with it. Shown only here, never again. Null for `slack`',
  })
  secret: string | null;
}

export class DestinationTestDto {
  @ApiProperty() ok: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Answered 404',
    description: 'Why it failed, in a few words; null when it worked',
  })
  error: string | null;
}
