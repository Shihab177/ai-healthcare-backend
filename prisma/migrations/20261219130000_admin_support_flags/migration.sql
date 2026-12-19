-- DropForeignKey
ALTER TABLE `support_tickets` DROP FOREIGN KEY `support_tickets_userId_fkey`;

-- DropIndex
DROP INDEX `support_tickets_userId_fkey` ON `support_tickets`;

-- AlterTable
ALTER TABLE `support_tickets` ADD COLUMN `appointmentId` CHAR(36) NULL,
    ADD COLUMN `assignedToId` CHAR(36) NULL,
    ADD COLUMN `category` ENUM('ACCOUNT', 'APPOINTMENT', 'PAYMENT', 'TECHNICAL', 'MEDICAL_RECORD', 'PRIVACY', 'OTHER') NOT NULL DEFAULT 'OTHER',
    ADD COLUMN `closedAt` DATETIME(3) NULL,
    ADD COLUMN `firstResponseAt` DATETIME(3) NULL,
    ADD COLUMN `lastActivityAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `resolvedAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `support_ticket_messages` (
    `id` CHAR(36) NOT NULL,
    `ticketId` CHAR(36) NOT NULL,
    `authorId` CHAR(36) NULL,
    `fromStaff` BOOLEAN NOT NULL DEFAULT false,
    `internal` BOOLEAN NOT NULL DEFAULT false,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `support_ticket_messages_ticketId_createdAt_idx`(`ticketId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `feature_flags` (
    `key` VARCHAR(64) NOT NULL,
    `enabled` BOOLEAN NOT NULL,
    `description` VARCHAR(255) NULL,
    `clientVisible` BOOLEAN NOT NULL DEFAULT true,
    `updatedById` CHAR(36) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ai_safety_reviews` (
    `id` CHAR(36) NOT NULL,
    `messageId` CHAR(36) NOT NULL,
    `reviewerId` CHAR(36) NULL,
    `outcome` ENUM('NO_ISSUE', 'CONTENT_ISSUE', 'SAFETY_ISSUE', 'RED_FLAG_FALSE_POSITIVE') NOT NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_safety_reviews_messageId_key`(`messageId`),
    INDEX `ai_safety_reviews_outcome_idx`(`outcome`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `support_tickets_userId_createdAt_idx` ON `support_tickets`(`userId`, `createdAt`);

-- CreateIndex
CREATE INDEX `support_tickets_assignedToId_status_idx` ON `support_tickets`(`assignedToId`, `status`);

-- AddForeignKey
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_appointmentId_fkey` FOREIGN KEY (`appointmentId`) REFERENCES `appointments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `support_ticket_messages` ADD CONSTRAINT `support_ticket_messages_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `support_tickets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `support_ticket_messages` ADD CONSTRAINT `support_ticket_messages_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `feature_flags` ADD CONSTRAINT `feature_flags_updatedById_fkey` FOREIGN KEY (`updatedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_safety_reviews` ADD CONSTRAINT `ai_safety_reviews_messageId_fkey` FOREIGN KEY (`messageId`) REFERENCES `ai_messages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_safety_reviews` ADD CONSTRAINT `ai_safety_reviews_reviewerId_fkey` FOREIGN KEY (`reviewerId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

