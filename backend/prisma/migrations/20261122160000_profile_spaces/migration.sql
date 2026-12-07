-- CreateEnum
CREATE TYPE "SpaceMediaStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED', 'DELETED');

-- CreateTable
CREATE TABLE "profile_spaces" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "draftVersion" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "publishedRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_spaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profile_space_revisions" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'editor',

    CONSTRAINT "profile_space_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "space_media" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL DEFAULT 'image/webp',
    "width" INTEGER,
    "height" INTEGER,
    "bytes" INTEGER,
    "status" "SpaceMediaStatus" NOT NULL DEFAULT 'PROCESSING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "space_media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "profile_spaces_ownerId_key" ON "profile_spaces"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "profile_spaces_publishedRevisionId_key" ON "profile_spaces"("publishedRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "profile_spaces_id_ownerId_key" ON "profile_spaces"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "profile_spaces_publishedRevisionId_id_key" ON "profile_spaces"("publishedRevisionId", "id");

-- CreateIndex
CREATE INDEX "profile_space_revisions_ownerId_publishedAt_idx" ON "profile_space_revisions"("ownerId", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "profile_space_revisions_spaceId_number_key" ON "profile_space_revisions"("spaceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "profile_space_revisions_id_spaceId_key" ON "profile_space_revisions"("id", "spaceId");

-- CreateIndex
CREATE UNIQUE INDEX "space_media_storageKey_key" ON "space_media"("storageKey");

-- CreateIndex
CREATE INDEX "space_media_ownerId_status_createdAt_idx" ON "space_media"("ownerId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "profile_spaces" ADD CONSTRAINT "profile_spaces_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_spaces" ADD CONSTRAINT "profile_spaces_publishedRevisionId_id_fkey" FOREIGN KEY ("publishedRevisionId", "id") REFERENCES "profile_space_revisions"("id", "spaceId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "profile_space_revisions" ADD CONSTRAINT "profile_space_revisions_spaceId_ownerId_fkey" FOREIGN KEY ("spaceId", "ownerId") REFERENCES "profile_spaces"("id", "ownerId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_space_revisions" ADD CONSTRAINT "profile_space_revisions_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_media" ADD CONSTRAINT "space_media_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The published pointer must refer to this Space (composite FK above), and
-- creation metadata must identify its owner. History is append-only.
ALTER TABLE "profile_space_revisions" ADD CONSTRAINT "space_revision_creator_owner" CHECK ("createdById" = "ownerId");
ALTER TABLE "profile_spaces" ADD CONSTRAINT "space_enabled_requires_publication" CHECK (NOT "enabled" OR "publishedRevisionId" IS NOT NULL);
ALTER TABLE "profile_spaces" ADD CONSTRAINT "space_version_nonnegative" CHECK ("draftVersion" >= 0);
CREATE FUNCTION reject_space_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published Space revisions are immutable';
END;
$$;
CREATE TRIGGER immutable_space_revision BEFORE UPDATE ON "profile_space_revisions"
  FOR EACH ROW EXECUTE FUNCTION reject_space_revision_update();
