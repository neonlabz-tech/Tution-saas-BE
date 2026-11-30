import { IsEmail } from 'class-validator';

export class TeacherForgotPasswordDto {
  @IsEmail()
  email: string;
}
