/*
  Warnings:

  - The values [OVERDUE,LATE] on the enum `InstallmentStatus` will be removed. If these variants are still used in the database, this will fail.
  - You are about to drop the column `date_of_birth` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `kyc_applicant_id` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `kyc_rejection_note` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `kyc_submitted_at` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `kyc_verified_at` on the `User` table. All the data in the column will be lost.
  - You are about to alter the column `credit_limit` on the `User` table. The data in that column could be lost. The data in that column will be cast from `Decimal(12,2)` to `DoublePrecision`.
  - A unique constraint covering the columns `[phone_number]` on the table `User` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[username]` on the table `User` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[google_id]` on the table `User` will be added. If there are existing duplicate values, this will fail.
  - Made the column `first_name` on table `User` required. This step will fail if there are existing NULL values in that column.
  - Made the column `last_name` on table `User` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterEnum
BEGIN;
CREATE TYPE "InstallmentStatus_new" AS ENUM ('PENDING', 'PARTIALLY_PAID', 'PAID');
ALTER TABLE "public"."Installment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Installment" ALTER COLUMN "status" TYPE "InstallmentStatus_new" USING ("status"::text::"InstallmentStatus_new");
ALTER TYPE "InstallmentStatus" RENAME TO "InstallmentStatus_old";
ALTER TYPE "InstallmentStatus_new" RENAME TO "InstallmentStatus";
DROP TYPE "public"."InstallmentStatus_old";
ALTER TABLE "Installment" ALTER COLUMN "status" SET DEFAULT 'PENDING';
COMMIT;

-- DropForeignKey
ALTER TABLE "Installment" DROP CONSTRAINT "Installment_loan_id_fkey";

-- DropForeignKey
ALTER TABLE "P2pApplication" DROP CONSTRAINT "P2pApplication_offer_id_fkey";

-- DropForeignKey
ALTER TABLE "PaymentMethod" DROP CONSTRAINT "PaymentMethod_user_id_fkey";

-- DropIndex
DROP INDEX "User_kyc_applicant_id_key";

-- AlterTable
ALTER TABLE "P2pApplication" ADD COLUMN     "description" TEXT,
ADD COLUMN     "proposed_interest_rate" DOUBLE PRECISION,
ADD COLUMN     "purpose" TEXT,
ADD COLUMN     "term_months" INTEGER DEFAULT 6;

-- AlterTable
ALTER TABLE "P2pOffer" ALTER COLUMN "interest_rate" DROP NOT NULL,
ALTER COLUMN "term_months" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "date_of_birth",
DROP COLUMN "kyc_applicant_id",
DROP COLUMN "kyc_rejection_note",
DROP COLUMN "kyc_submitted_at",
DROP COLUMN "kyc_verified_at",
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "google_id" TEXT,
ADD COLUMN     "is_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "middle_name" TEXT,
ADD COLUMN     "otp" TEXT,
ADD COLUMN     "otp_expires" TIMESTAMP(3),
ADD COLUMN     "phone_country_code" TEXT DEFAULT '+63',
ADD COLUMN     "reset_otp" TEXT,
ADD COLUMN     "reset_otp_expires" TIMESTAMP(3),
ADD COLUMN     "username" TEXT,
ALTER COLUMN "first_name" SET NOT NULL,
ALTER COLUMN "last_name" SET NOT NULL,
ALTER COLUMN "credit_limit" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "credit_score" SET DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_number_key" ON "User"("phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_google_id_key" ON "User"("google_id");

-- AddForeignKey
ALTER TABLE "Installment" ADD CONSTRAINT "Installment_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "Loan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentMethod" ADD CONSTRAINT "PaymentMethod_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "P2pApplication" ADD CONSTRAINT "P2pApplication_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "P2pOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
