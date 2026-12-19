/*
  Warnings:

  - Added the required column `endsAt` to the `appointments` table without a default value. This is not possible if the table is not empty.
  - Added the required column `startsAt` to the `appointments` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE `appointment_slots` ADD COLUMN `heldByPatientId` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `appointments` ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `cancelledById` CHAR(36) NULL,
    ADD COLUMN `checkedInAt` DATETIME(3) NULL,
    ADD COLUMN `completedAt` DATETIME(3) NULL,
    ADD COLUMN `confirmedAt` DATETIME(3) NULL,
    ADD COLUMN `currency` VARCHAR(3) NOT NULL DEFAULT 'BDT',
    ADD COLUMN `endsAt` DATETIME(3) NOT NULL,
    ADD COLUMN `feeAmount` DECIMAL(10, 2) NULL,
    ADD COLUMN `rescheduleCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `startsAt` DATETIME(3) NOT NULL,
    ADD COLUMN `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Dhaka';

-- AlterTable
ALTER TABLE `doctor_availability` ADD COLUMN `slotMinutes` SMALLINT NOT NULL DEFAULT 15;

-- AlterTable
ALTER TABLE `doctor_profiles` ADD COLUMN `autoConfirmBookings` BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE `doctor_time_off` (
    `id` CHAR(36) NOT NULL,
    `doctorId` CHAR(36) NOT NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `reason` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `doctor_time_off_doctorId_startsAt_endsAt_idx`(`doctorId`, `startsAt`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `appointment_slots_heldByPatientId_status_idx` ON `appointment_slots`(`heldByPatientId`, `status`);

-- CreateIndex
CREATE INDEX `appointments_patientId_startsAt_idx` ON `appointments`(`patientId`, `startsAt`);

-- CreateIndex
CREATE INDEX `appointments_doctorId_startsAt_idx` ON `appointments`(`doctorId`, `startsAt`);

-- AddForeignKey
ALTER TABLE `doctor_time_off` ADD CONSTRAINT `doctor_time_off_doctorId_fkey` FOREIGN KEY (`doctorId`) REFERENCES `doctor_profiles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
