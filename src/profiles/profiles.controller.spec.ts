import { Test, TestingModule } from '@nestjs/testing';

import { JwtGuard } from '../auth/jwt/jwt.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

describe('ProfilesController', () => {
  let controller: ProfilesController;
  const service = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProfilesController],
      providers: [{ provide: ProfilesService, useValue: service }],
    })
      .overrideGuard(JwtGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ProfilesController);
  });

  it('uses the userId returned by JwtStrategy.validate()', async () => {
    const user = await JwtStrategy.prototype.validate.call(undefined, {
      sub: 'user-1',
      sid: 'session-1',
      email: 'a@b.c',
    });
    const req = { user } as Parameters<ProfilesController['findAll']>[0];

    await controller.findAll(req);
    await controller.findOne(req, 'p1');
    await controller.remove(req, 'p1');

    expect(service.findAll).toHaveBeenCalledWith('user-1');
    expect(service.findOne).toHaveBeenCalledWith('user-1', 'p1');
    expect(service.remove).toHaveBeenCalledWith('user-1', 'p1');
  });
});
