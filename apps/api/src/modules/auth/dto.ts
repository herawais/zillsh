import { ApiProperty } from '@nestjs/swagger';
import { TeamDto } from '../teams/dto.js';
import {
  IsEmail,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export class NewAccountDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiProperty({ format: 'email', maxLength: 254 })
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ minLength: 12, maxLength: 256 })
  @IsString()
  @MinLength(12)
  @MaxLength(256)
  password: string;
}

export class LoginDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ maxLength: 256 })
  @IsString()
  @MaxLength(256)
  password: string;
}

export class SetupStatusDto {
  @ApiProperty({ description: 'True while no account exists' })
  needed: boolean;
}

export class MeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ format: 'email' })
  email: string;
}

export class MeWithTeamsDto extends MeDto {
  @ApiProperty({
    type: [TeamDto],
    description: 'Your teams, with your role in each',
  })
  teams: TeamDto[];
}

export const toMe = (user: {
  id: string;
  name: string;
  email: string;
}): MeDto => ({
  id: user.id,
  name: user.name,
  email: user.email,
});
