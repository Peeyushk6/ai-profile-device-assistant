import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { ProfileType } from '../entities/profile.entity';

const CREATABLE_PROFILE_TYPES: ProfileType[] = [
  ProfileType.STANDARD,
  ProfileType.CHILD,
];

export class CreateProfileDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string;

  @IsOptional()
  @IsIn(CREATABLE_PROFILE_TYPES)
  profileType?: ProfileType;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  avatar?: string;
}
