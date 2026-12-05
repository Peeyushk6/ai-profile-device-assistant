import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  RelationId,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

export enum ProfileType {
  ROOT = 'ROOT',
  STANDARD = 'STANDARD',
  CHILD = 'CHILD',
}

@Entity('profiles')
// Case-insensitive name uniqueness (UQ_profiles_user_id_lower_name) is a
// functional index that TypeORM decorators can't express; it lives in a migration.
@Index('UQ_profiles_one_root_per_user', ['user'], {
  unique: true,
  where: `"profile_type" = 'ROOT'`,
})
export class Profile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @RelationId((profile: Profile) => profile.user)
  userId: string;

  @Column({ type: 'varchar', length: 50 })
  name: string;

  @Column({
    name: 'profile_type',
    type: 'enum',
    enum: ProfileType,
    default: ProfileType.STANDARD,
  })
  profileType: ProfileType;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  avatar: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
