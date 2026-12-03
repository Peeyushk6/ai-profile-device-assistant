import { MigrationInterface, QueryRunner } from 'typeorm';

export class MakeProfileNameUniqueCaseInsensitive1796300000000 implements MigrationInterface {
  name = 'MakeProfileNameUniqueCaseInsensitive1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // No data is modified. Existing duplicates must be resolved manually
    // (or via an explicitly approved data migration) before this can run.
    const duplicates: Array<{
      user_id: string;
      normalized_name: string;
      count: string;
    }> = await queryRunner.query(`
      SELECT "user_id", lower(btrim("name")) AS normalized_name, count(*) AS count
      FROM "profiles"
      GROUP BY "user_id", lower(btrim("name"))
      HAVING count(*) > 1
      ORDER BY "user_id"
    `);

    if (duplicates.length > 0) {
      const details = duplicates
        .slice(0, 20)
        .map(
          (d) =>
            `user_id=${d.user_id} name="${d.normalized_name}" count=${d.count}`,
        )
        .join('; ');

      throw new Error(
        `Cannot create UQ_profiles_user_id_lower_name: ${duplicates.length} ` +
          `case-insensitive duplicate profile name group(s) exist. ` +
          `Resolve them manually before re-running this migration. ` +
          `${details}${duplicates.length > 20 ? '; ...' : ''}`,
      );
    }

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_profiles_user_id_lower_name" ON "profiles" ("user_id", lower(btrim("name")))`,
    );

    await queryRunner.query(`DROP INDEX "public"."UQ_profiles_user_id_name"`);
  }

  // up() transforms no data, so rollback is lossless. Any names changed
  // manually while resolving duplicates before up() are NOT restored.
  // The old exact-match index is looser than the new one, so recreating it
  // cannot fail on data that satisfied the new index.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_profiles_user_id_name" ON "profiles" ("user_id", "name")`,
    );

    await queryRunner.query(
      `DROP INDEX "public"."UQ_profiles_user_id_lower_name"`,
    );
  }
}
