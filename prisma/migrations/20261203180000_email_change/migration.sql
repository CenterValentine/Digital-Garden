-- AlterEnum
ALTER TYPE "AuthTokenPurpose" ADD VALUE 'email_change';

-- AlterTable
ALTER TABLE "AuthToken" ADD COLUMN     "newEmail" VARCHAR(255);
