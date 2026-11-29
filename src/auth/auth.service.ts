import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { GoogleUser } from './interfaces/google-user.interface';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly jwtService: JwtService,
  ) {}

  async validateGoogleUser(googleUser: GoogleUser) {
    let user = await this.userRepository.findOne({
      where: { googleId: googleUser.googleId },
    });

    if (!user) {
      const existingEmailUser = await this.userRepository.findOne({
        where: { email: googleUser.email },
      });

      if (existingEmailUser) {
        if (existingEmailUser.googleId) {
          throw new Error(
            'Email is already associated with another Google account',
          );
        }

        existingEmailUser.googleId = googleUser.googleId;
        existingEmailUser.name = googleUser.name;

        user = await this.userRepository.save(existingEmailUser);
      } else {
        user = this.userRepository.create({
          googleId: googleUser.googleId,
          email: googleUser.email,
          name: googleUser.name,
        });

        user = await this.userRepository.save(user);
      }
    }

    const payload = {
      sub: user.id,
      email: user.email,
    };

    const accessToken = await this.jwtService.signAsync(payload);

    return {
      user,
      accessToken,
    };
  }
}
