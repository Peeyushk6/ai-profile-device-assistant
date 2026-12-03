import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { CreateProfileDto } from './dto/create-profile.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { Profile, ProfileType } from './entities/profile.entity';

@Injectable()
export class ProfilesService {
  private readonly MAX_PROFILES_PER_USER = 5;

  constructor(
    @InjectRepository(Profile)
    private readonly profileRepository: Repository<Profile>,

    private readonly dataSource: DataSource,
  ) {}

  async create(userId: string, dto: CreateProfileDto): Promise<Profile> {
    const profileType = dto.profileType ?? ProfileType.STANDARD;

    if (profileType === ProfileType.ROOT) {
      throw new BadRequestException(
        'ROOT profile cannot be created through this endpoint',
      );
    }

    const name = dto.name?.trim();

    if (!name) {
      throw new BadRequestException('Profile name must not be empty');
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        // Lock the account row to serialize profile creation
        // for the same user.
        const user = await manager.getRepository(User).findOne({
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!user) {
          throw new NotFoundException('User not found');
        }

        const profileRepository = manager.getRepository(Profile);

        const profileCount = await profileRepository.count({
          where: {
            user: { id: userId },
          },
        });

        if (profileCount >= this.MAX_PROFILES_PER_USER) {
          throw new BadRequestException(
            `A user can have a maximum of ${this.MAX_PROFILES_PER_USER} profiles`,
          );
        }

        const profile = profileRepository.create({
          user,
          name,
          profileType,
          avatar: dto.avatar ?? null,
        });

        return await profileRepository.save(profile);
      });
    } catch (error) {
      this.rethrowIfUniqueViolation(error);

      throw error;
    }
  }

  async findAll(userId: string): Promise<Profile[]> {
    return this.profileRepository.find({
      where: {
        user: { id: userId },
      },
      order: { createdAt: 'ASC' },
    });
  }

  async findOne(userId: string, profileId: string): Promise<Profile> {
    const profile = await this.profileRepository.findOne({
      where: {
        id: profileId,
        user: { id: userId },
      },
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }

    return profile;
  }

  async update(
    userId: string,
    profileId: string,
    dto: UpdateProfileDto,
  ): Promise<Profile> {
    const profile = await this.findOne(userId, profileId);

    if (dto.name !== undefined) {
      const name = dto.name.trim();

      if (!name) {
        throw new BadRequestException('Profile name must not be empty');
      }

      profile.name = name;
    }

    if (dto.avatar !== undefined) {
      profile.avatar = dto.avatar;
    }

    try {
      return await this.profileRepository.save(profile);
    } catch (error) {
      this.rethrowIfUniqueViolation(error);

      throw error;
    }
  }

  async remove(userId: string, profileId: string): Promise<void> {
    const profile = await this.findOne(userId, profileId);

    if (profile.profileType === ProfileType.ROOT) {
      throw new BadRequestException('ROOT profile cannot be deleted');
    }

    await this.profileRepository.remove(profile);
  }

  private rethrowIfUniqueViolation(error: unknown): void {
    if (!(error instanceof QueryFailedError)) {
      return;
    }

    const driverError = error.driverError as {
      code?: string;
      constraint?: string;
    };

    if (driverError.code !== '23505') {
      return;
    }

    if (driverError.constraint === 'UQ_profiles_user_id_lower_name') {
      throw new ConflictException('A profile with this name already exists');
    }

    if (driverError.constraint === 'UQ_profiles_one_root_per_user') {
      throw new ConflictException('This account already has a ROOT profile');
    }
  }
}
