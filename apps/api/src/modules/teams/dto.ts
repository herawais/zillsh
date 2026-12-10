import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MANAGERS, ROLES, type Role } from './roles.js';

export class TeamNameDto {
  @ApiProperty({ minLength: 1, maxLength: 64 })
  @IsString()
  @Length(1, 64)
  name: string;
}

const BASE_DOMAIN =
  /^(?=.{1,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Owners change any of these; omitted fields stay as they are. */
export class UpdateTeamDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 64 })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @ApiPropertyOptional({
    example: 'zill.example.com',
    description:
      'Instances without a domain of their own get <name>.<baseDomain>. Existing instances keep their host name',
  })
  @IsOptional()
  @Matches(BASE_DOMAIN, { message: 'baseDomain must be a lower-case DNS name' })
  baseDomain?: string;

  @ApiPropertyOptional({ enum: ['none', 'letsencrypt'] })
  @IsOptional()
  @IsIn(['none', 'letsencrypt'])
  tls?: 'none' | 'letsencrypt';

  @ApiPropertyOptional({
    format: 'email',
    description: "Let's Encrypt account email",
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  tlsEmail?: string;
}

export class RoleDto {
  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role: Role;
}

/** Only for accepting while logged out: the new account's details. */
export class AcceptInviteDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional({ format: 'email', maxLength: 254 })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ minLength: 12, maxLength: 256 })
  @IsOptional()
  @IsString()
  @MinLength(12)
  @MaxLength(256)
  password?: string;
}

export class TeamDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES, description: 'Your role in this team' })
  role: Role;

  @ApiProperty({ type: String, nullable: true })
  baseDomain: string | null;

  @ApiProperty({ enum: ['none', 'letsencrypt'] })
  tls: 'none' | 'letsencrypt';

  @ApiProperty({ type: String, nullable: true })
  tlsEmail: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Where notifications are sent. Shown to owners and admins only: a webhook URL is often a secret itself',
  })
  webhookUrl: string | null;
}

/** A team with my role in it, as every endpoint returns it. */
export const toTeam = (
  team: {
    id: string;
    name: string;
    baseDomain: string | null;
    tls: 'none' | 'letsencrypt';
    tlsEmail: string | null;
    webhookUrl?: string | null;
  },
  role: Role,
): TeamDto => ({
  id: team.id,
  name: team.name,
  role,
  baseDomain: team.baseDomain,
  tls: team.tls,
  tlsEmail: team.tlsEmail,
  webhookUrl: MANAGERS.includes(role) ? (team.webhookUrl ?? null) : null,
});

export class MemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ format: 'email' })
  email: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty()
  joinedAt: Date;
}

export class InviteDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty()
  expiresAt: Date;

  @ApiProperty()
  createdAt: Date;
}

export class CreatedInviteDto extends InviteDto {
  @ApiProperty({
    description: 'The secret part of the invite link. Shown only once.',
  })
  token: string;
}

export class InvitePreviewDto {
  @ApiProperty()
  teamName: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty()
  expiresAt: Date;
}
