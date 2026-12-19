-- Existing notifications were created before push delivery existed: do not push them now.
-- AlterTable
ALTER TABLE `device_tokens` ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- AlterTable
ALTER TABLE `health_metrics` ADD COLUMN `clientRef` CHAR(36) NULL,
    ADD COLUMN `context` VARCHAR(30) NULL,
    ADD COLUMN `recordedById` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `medication_reminders` ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `endDate` DATE NULL,
    ADD COLUMN `nextDoseAt` DATETIME(3) NULL,
    ADD COLUMN `startDate` DATE NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- AlterTable
ALTER TABLE `notifications` ADD COLUMN `dedupeKey` VARCHAR(150) NULL,
    ADD COLUMN `pushAttempts` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `pushClaim` CHAR(36) NULL,
    ADD COLUMN `pushError` VARCHAR(255) NULL,
    ADD COLUMN `pushNextAttemptAt` DATETIME(3) NULL,
    ADD COLUMN `pushStatus` ENUM('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    ADD COLUMN `pushedAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `notification_preferences` (
    `userId` CHAR(36) NOT NULL,
    `appointmentReminders` BOOLEAN NOT NULL DEFAULT true,
    `medicationReminders` BOOLEAN NOT NULL DEFAULT true,
    `careUpdates` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `device_tokens_userId_revokedAt_idx` ON `device_tokens`(`userId`, `revokedAt`);

-- CreateIndex
CREATE UNIQUE INDEX `health_metrics_patientId_clientRef_key` ON `health_metrics`(`patientId`, `clientRef`);

-- CreateIndex (new unique index first, so the reminderId foreign key always has an index)
CREATE UNIQUE INDEX `medication_logs_reminderId_scheduledAt_key` ON `medication_logs`(`reminderId`, `scheduledAt`);

-- DropIndex
DROP INDEX `medication_logs_reminderId_scheduledAt_idx` ON `medication_logs`;

-- CreateIndex
CREATE INDEX `medication_reminders_enabled_nextDoseAt_idx` ON `medication_reminders`(`enabled`, `nextDoseAt`);

-- CreateIndex
CREATE UNIQUE INDEX `notifications_dedupeKey_key` ON `notifications`(`dedupeKey`);

-- CreateIndex
CREATE INDEX `notifications_pushStatus_pushNextAttemptAt_idx` ON `notifications`(`pushStatus`, `pushNextAttemptAt`);

-- AddForeignKey
ALTER TABLE `health_metrics` ADD CONSTRAINT `health_metrics_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_preferences` ADD CONSTRAINT `notification_preferences_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: old notifications are not pushed.
UPDATE `notifications` SET `pushStatus` = 'SKIPPED', `pushError` = 'created before push delivery';
