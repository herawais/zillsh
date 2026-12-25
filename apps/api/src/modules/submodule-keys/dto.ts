import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { GIT_URL } from '../instances/git.js';

export class NewSubmoduleKeyDto {
  @ApiProperty({
    example: 'git@github.com:acme/shared.git',
    description:
      "The submodule's repository, over SSH. Any way to write its address counts as the same repository: with or without .git, scp-like or ssh://",
  })
  @IsString()
  @MaxLength(300)
  @Matches(GIT_URL, { message: 'url must be an SSH repository URL' })
  @Matches(/^(?!https:)/, {
    message:
      'url must be an SSH repository URL: a public HTTPS submodule needs no key',
  })
  url: string;
}

export class DeleteSubmoduleKeyDto {
  @ApiPropertyOptional({
    default: false,
    description:
      'Delete it although repositories chose it: they no longer do, and their next update fails if it still needs the submodule. Without it, 409 in_use',
  })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

export class SubmoduleKeyInstanceDto {
  @ApiProperty({ example: 'k3x9m2pa' }) id: string;
  @ApiProperty({ example: 'shop' }) name: string;
}

export class SubmoduleKeyDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'git@github.com:acme/shared.git' }) url: string;
  @ApiProperty({ example: 'acme/shared' }) name: string;

  @ApiProperty({
    description: 'Add it to that repository as a read-only deploy key',
  })
  publicKey: string;

  @ApiProperty({
    type: [SubmoduleKeyInstanceDto],
    description: 'The instances with a repository that chose it, by name',
  })
  instances: SubmoduleKeyInstanceDto[];

  @ApiProperty() createdAt: Date;
}

export class SubmoduleKeyConflictDto {
  @ApiProperty({ example: 409 }) statusCode: number;
  @ApiProperty({ example: 'Conflict' }) error: string;
  @ApiProperty({ example: 'Repositories of shop, staging use this key' })
  message: string;
  @ApiProperty({ enum: ['in_use'] }) code: 'in_use';
  @ApiProperty({ type: [SubmoduleKeyInstanceDto] })
  instances: SubmoduleKeyInstanceDto[];
}
