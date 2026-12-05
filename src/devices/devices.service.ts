import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';

import { Device } from './entities/device.entity';
import { User } from '../users/entities/user.entity';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

const MAX_DEVICES_PER_ACCOUNT = 10;

@Injectable()
export class DevicesService {
  constructor(
    @InjectRepository(Device)
    private readonly deviceRepository: Repository<Device>,
    private readonly dataSource: DataSource,
  ) {}

  async create(userId: string, dto: CreateDeviceDto) {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const userRepository = manager.getRepository(User);
        const deviceRepository = manager.getRepository(Device);

        // Lock the account row to serialize device registration.
        const user = await userRepository.findOne({
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!user) {
          throw new NotFoundException('User not found');
        }

        const existingCount = await deviceRepository.count({
          where: { user: { id: userId } },
        });

        if (existingCount >= MAX_DEVICES_PER_ACCOUNT) {
          throw new BadRequestException(
            `Maximum ${MAX_DEVICES_PER_ACCOUNT} devices allowed per account`,
          );
        }

        const device = deviceRepository.create({
          user,
          deviceIdentifier: dto.deviceIdentifier,
          deviceName: dto.deviceName,
          deviceType: dto.deviceType,
          platform: dto.platform ?? null,
          lastSeenAt: null,
        });

        const savedDevice = await deviceRepository.save(device);

        return this.toResponse(savedDevice);
      });
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const driverError = error.driverError as {
          code?: string;
          constraint?: string;
        };

        if (
          driverError.code === '23505' &&
          driverError.constraint === 'UQ_devices_user_identifier'
        ) {
          throw new ConflictException(
            'This device is already registered to your account',
          );
        }
      }

      throw error;
    }
  }

  async findAll(userId: string) {
    const devices = await this.deviceRepository.find({
      where: { user: { id: userId } },
      order: { createdAt: 'DESC' },
    });

    return devices.map((device) => this.toResponse(device));
  }

  async findOne(userId: string, deviceId: string) {
    const device = await this.deviceRepository.findOne({
      where: {
        id: deviceId,
        user: { id: userId },
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return this.toResponse(device);
  }

  async update(userId: string, deviceId: string, dto: UpdateDeviceDto) {
    const device = await this.deviceRepository.findOne({
      where: {
        id: deviceId,
        user: { id: userId },
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    if (dto.deviceName !== undefined) {
      device.deviceName = dto.deviceName;
    }

    if (dto.platform !== undefined) {
      device.platform = dto.platform;
    }

    const updatedDevice = await this.deviceRepository.save(device);

    return this.toResponse(updatedDevice);
  }

  async remove(userId: string, deviceId: string) {
    const device = await this.deviceRepository.findOne({
      where: {
        id: deviceId,
        user: { id: userId },
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    await this.deviceRepository.remove(device);

    return {
      message: 'Device removed successfully',
    };
  }

  private toResponse(device: Device) {
    return {
      id: device.id,
      deviceIdentifier: device.deviceIdentifier,
      deviceName: device.deviceName,
      deviceType: device.deviceType,
      platform: device.platform,
      lastSeenAt: device.lastSeenAt,
      createdAt: device.createdAt,
      updatedAt: device.updatedAt,
      userId: device.userId,
    };
  }
}
