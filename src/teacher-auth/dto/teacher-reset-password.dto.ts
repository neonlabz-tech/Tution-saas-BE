import { IsString, MinLength } from 'class-validator';

export class TeacherResetPasswordDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(8)
  newPassword: string;
}
