import {
  Column,
  CreateDateColumn,
  Entity,
  Index, // Add this
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  RelationId,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

export enum DeviceType {
  TV = 'TV',
  MOBILE = 'MOBILE',
  TABLET = 'TABLET',
  WEB = 'WEB',
  CONSOLE = 'CONSOLE',
  OTHER = 'OTHER',
}

@Entity('devices')
@Index('UQ_devices_user_identifier', ['user', 'deviceIdentifier'], {
  unique: true,
})
export class Device {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @RelationId((device: Device) => device.user)
  userId: string;

  @Column({ name: 'device_identifier', type: 'varchar', length: 128 })
  deviceIdentifier: string;

  @Column({ name: 'device_name', type: 'varchar', length: 100 })
  deviceName: string;

  @Column({ name: 'device_type', type: 'varchar', length: 20 })
  deviceType: DeviceType;

  @Column({ type: 'varchar', length: 50, nullable: true })
  platform: string | null;

  @Column({
    name: 'last_seen_at',
    type: 'timestamptz',
    nullable: true,
  })
  lastSeenAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
