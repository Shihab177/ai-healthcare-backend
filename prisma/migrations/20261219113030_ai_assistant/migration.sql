-- AlterTable
ALTER TABLE `ai_messages` ADD COLUMN `citations` JSON NULL,
    ADD COLUMN `inputTokens` INTEGER NULL,
    ADD COLUMN `kind` VARCHAR(20) NULL,
    ADD COLUMN `latencyMs` INTEGER NULL,
    ADD COLUMN `outputTokens` INTEGER NULL,
    MODIFY `safetyStatus` ENUM('OK', 'EMERGENCY_ESCALATED', 'REFUSED', 'BLOCKED', 'INSUFFICIENT_EVIDENCE') NOT NULL DEFAULT 'OK';

-- AlterTable
ALTER TABLE `ai_sources` ADD COLUMN `chunkCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `clinicalReviewer` VARCHAR(200) NULL,
    ADD COLUMN `reviewNotes` TEXT NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- CreateTable
CREATE TABLE `ai_source_chunks` (
    `id` CHAR(36) NOT NULL,
    `sourceId` CHAR(36) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `heading` VARCHAR(255) NULL,
    `content` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_source_chunks_sourceId_ordinal_key`(`sourceId`, `ordinal`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_source_chunks` ADD CONSTRAINT `ai_source_chunks_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `ai_sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
