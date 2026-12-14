import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateInstituteDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Institute name must be a string' })
  @IsNotEmpty({ message: 'Institute name is required' })
  @MinLength(2, { message: 'Institute name must be at least 2 characters' })
  @MaxLength(80, { message: 'Institute name must be at most 80 characters' })
  name?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid institute email' })
  email?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phone?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  about?: string;

  @IsOptional()
  @IsString()
  logo?: string | null;
}
