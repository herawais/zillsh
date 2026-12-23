import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
} from '@nestjs/swagger';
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
import { ROLES, type Role } from './roles.js';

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

  @ApiPropertyOptional({
    enum: ['none', 'letsencrypt'],
    description:
      'Certificates for domains on servers. In the cluster, cert-manager decides',
  })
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

/**
 * A new team: its name, and the domain and certificates it may start with,
 * checked as UpdateTeamDto checks them.
 */
export class CreateTeamDto extends IntersectionType(
  TeamNameDto,
  OmitType(UpdateTeamDto, ['name'] as const),
) {}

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

  @ApiProperty({
    enum: ['none', 'letsencrypt'],
    description:
      'Certificates for domains on servers. In the cluster, cert-manager decides',
  })
  tls: 'none' | 'letsencrypt';

  @ApiProperty({ type: String, nullable: true })
  tlsEmail: string | null;
}

/** A team with my role in it, as every endpoint returns it. */
export const toTeam = (
  team: {
    id: string;
    name: string;
    baseDomain: string | null;
    tls: 'none' | 'letsencrypt';
    tlsEmail: string | null;
  },
  role: Role,
): TeamDto => ({
  id: team.id,
  name: team.name,
  role,
  baseDomain: team.baseDomain,
  tls: team.tls,
  tlsEmail: team.tlsEmail,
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
