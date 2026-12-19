-- AlterTable
ALTER TABLE `medical_records` ADD COLUMN `originalName` VARCHAR(255) NULL,
    ADD COLUMN `rejectReason` VARCHAR(255) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- AlterTable
ALTER TABLE `prescriptions` ADD COLUMN `cancellationReason` VARCHAR(500) NULL,
    ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `diagnosis` VARCHAR(500) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- CreateIndex
CREATE INDEX `medical_records_patientId_status_idx` ON `medical_records`(`patientId`, `status`);

-- RenameIndex
ALTER TABLE `prescriptions` RENAME INDEX `prescriptions_consultationId_fkey` TO `prescriptions_consultationId_idx`;
