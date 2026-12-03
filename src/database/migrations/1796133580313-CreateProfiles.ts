import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProfiles1796133580313 implements MigrationInterface {
  name = 'CreateProfiles1796133580313';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."profiles_profile_type_enum" AS ENUM('ROOT', 'STANDARD', 'CHILD')`,
    );

    await queryRunner.query(
      `CREATE TABLE "profiles" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "name" character varying(50) NOT NULL,
        "profile_type" "public"."profiles_profile_type_enum" NOT NULL DEFAULT 'STANDARD',
        "avatar" character varying(255),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_8e520eb4da7dc01d0e190447c8e" PRIMARY KEY ("id")
      )`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_profiles_user_id_name" ON "profiles" ("user_id", "name")`,
    );

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_profiles_one_root_per_user"
      ON "profiles" ("user_id")
      WHERE "profile_type" = 'ROOT'
    `);

    await queryRunner.query(
      `ALTER TABLE "profiles" ADD CONSTRAINT "FK_9e432b7df0d182f8d292902d1a2" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "profiles" DROP CONSTRAINT "FK_9e432b7df0d182f8d292902d1a2"`,
    );

    await queryRunner.query(
      `DROP INDEX "public"."UQ_profiles_one_root_per_user"`,
    );

    await queryRunner.query(`DROP INDEX "public"."UQ_profiles_user_id_name"`);

    await queryRunner.query(`DROP TABLE "profiles"`);

    await queryRunner.query(`DROP TYPE "public"."profiles_profile_type_enum"`);
  }
}
