import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';

import { Profile, ProfileType } from './entities/profile.entity';
import { ProfilesService } from './profiles.service';
import { User } from '../users/entities/user.entity';

const uniqueViolation = (constraint: string) =>
  new QueryFailedError('INSERT', [], {
    code: '23505',
    constraint,
  } as unknown as Error);

describe('ProfilesService', () => {
  let service: ProfilesService;

  const profileRepo = {
    count: jest.fn(),
    create: jest.fn((v: unknown) => v),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
  };
  const userRepo = { findOne: jest.fn() };
  const manager = {
    getRepository: jest.fn((entity: unknown) =>
      entity === User ? userRepo : profileRepo,
    ),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    userRepo.findOne.mockResolvedValue({ id: 'u1' });
    profileRepo.count.mockResolvedValue(1);
    profileRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfilesService,
        { provide: getRepositoryToken(Profile), useValue: profileRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get(ProfilesService);
  });

  describe('create', () => {
    it('creates a STANDARD profile with a trimmed name', async () => {
      const result = await service.create('u1', { name: '  Kids  ' });

      expect(result).toMatchObject({
        name: 'Kids',
        profileType: ProfileType.STANDARD,
      });
    });

    it('rejects whitespace-only names', async () => {
      await expect(service.create('u1', { name: '   ' })).rejects.toThrow(
        BadRequestException,
      );
      expect(profileRepo.save).not.toHaveBeenCalled();
    });

    it('rejects ROOT creation', async () => {
      await expect(
        service.create('u1', { name: 'Root', profileType: ProfileType.ROOT }),
      ).rejects.toThrow(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('rejects creation beyond five profiles', async () => {
      profileRepo.count.mockResolvedValue(5);

      await expect(service.create('u1', { name: 'Sixth' })).rejects.toThrow(
        BadRequestException,
      );
      expect(profileRepo.save).not.toHaveBeenCalled();
    });

    it('maps case-insensitive duplicate names to a conflict', async () => {
      profileRepo.save.mockRejectedValue(
        uniqueViolation('UQ_profiles_user_id_lower_name'),
      );

      const err = await service
        .create('u1', { name: 'KIDS' })
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).message).toBe(
        'A profile with this name already exists',
      );
    });

    it('maps the duplicate ROOT constraint to a conflict', async () => {
      profileRepo.save.mockRejectedValue(
        uniqueViolation('UQ_profiles_one_root_per_user'),
      );

      const err = await service
        .create('u1', { name: 'X' })
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).message).toBe(
        'This account already has a ROOT profile',
      );
    });

    it('preserves unexpected database errors', async () => {
      const other = uniqueViolation('some_other_constraint');
      profileRepo.save.mockRejectedValue(other);
      await expect(service.create('u1', { name: 'X' })).rejects.toBe(other);

      const generic = new Error('connection lost');
      profileRepo.save.mockRejectedValue(generic);
      await expect(service.create('u1', { name: 'X' })).rejects.toBe(generic);
    });
  });

  describe('update', () => {
    it('maps duplicate names to a conflict', async () => {
      profileRepo.findOne.mockResolvedValue({ id: 'p1', name: 'A' });
      profileRepo.save.mockRejectedValue(
        uniqueViolation('UQ_profiles_user_id_lower_name'),
      );

      await expect(service.update('u1', 'p1', { name: 'b' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('rejects whitespace-only names', async () => {
      profileRepo.findOne.mockResolvedValue({ id: 'p1', name: 'A' });

      await expect(service.update('u1', 'p1', { name: '  ' })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('remove', () => {
    it('rejects ROOT deletion', async () => {
      profileRepo.findOne.mockResolvedValue({
        id: 'p1',
        profileType: ProfileType.ROOT,
      });

      await expect(service.remove('u1', 'p1')).rejects.toThrow(
        BadRequestException,
      );
      expect(profileRepo.remove).not.toHaveBeenCalled();
    });
  });

  describe('cross-account access', () => {
    beforeEach(() => profileRepo.findOne.mockResolvedValue(null));

    it('GET scopes by owner and returns not found', async () => {
      await expect(service.findOne('other', 'p1')).rejects.toThrow(
        NotFoundException,
      );
      expect(profileRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'p1', user: { id: 'other' } },
      });
    });

    it('PATCH returns not found without saving', async () => {
      await expect(
        service.update('other', 'p1', { name: 'x' }),
      ).rejects.toThrow(NotFoundException);
      expect(profileRepo.save).not.toHaveBeenCalled();
    });

    it('DELETE returns not found without removing', async () => {
      await expect(service.remove('other', 'p1')).rejects.toThrow(
        NotFoundException,
      );
      expect(profileRepo.remove).not.toHaveBeenCalled();
    });
  });
});
