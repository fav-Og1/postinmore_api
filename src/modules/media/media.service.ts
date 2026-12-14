import { randomUUID } from "node:crypto";
import { basename, extname } from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { hasPermission } from "../organizations/access-policy.js";
import { storageProvider } from "./storage.js";
import { enqueueMediaDeletion, enqueueMediaProcessing } from "./media.queue.js";
import { publishRealtimeEvent } from "../notifications/notification.service.js";

const execFileAsync = promisify(execFile);
const MAX_MULTIPART_PARTS = 10_000;
const PART_SIZE = 8 * 1024 * 1024;
const UPLOAD_SESSION_MS = 60 * 60 * 1000;
const mimeExtensions: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
  "video/mp4": [".mp4"],
  "video/quicktime": [".mov"],
  "video/webm": [".webm"],
};

async function requireMediaAccess(userId: string, organizationId: string, permission: "CREATE_CONTENT" | "VIEW_CONTENT" | "DELETE_CONTENT") {
  const membership = await requireOrganizationMember(userId, organizationId);
  const grantRows = await prisma.membership.findUnique({
    where: { id: membership.id },
    include: { permissions: true, categoryRoles: true },
  });
  if (!grantRows || !hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: grantRows.permissions,
    categoryRoles: grantRows.categoryRoles,
  }, permission, "SOCIAL")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to manage media");
  }
  return membership;
}

async function canViewOrganizationMedia(userId: string, organizationId: string) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: membership.id }, include: { permissions: true, categoryRoles: true } });
  return membership.organization.ownerUserId === userId || membership.role === "ADMIN" || Boolean(grants?.permissions.some((item) => item.permission === "VIEW_CONTENT" && (item.category === "GLOBAL" || item.category === "SOCIAL"))) || Boolean(grants?.categoryRoles.some((item) => item.role === "ADMIN" && (item.category === "GLOBAL" || item.category === "SOCIAL")));
}

function cleanFilename(value: string): string {
  const safe = basename(value.replaceAll("\\", "/"))
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .slice(0, 180);
  return safe && safe !== "." ? safe : "upload";
}

function detectMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && Buffer.from(bytes.subarray(1, 4)).toString() === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString() === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString() === "WEBP") return "image/webp";
  if (bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(Buffer.from(bytes.subarray(0, 6)).toString())) return "image/gif";
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString() === "ftyp") {
    return Buffer.from(bytes.subarray(8, 12)).toString().toLowerCase().includes("qt") ? "video/quicktime" : "video/mp4";
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

function assertObjectStorageConfigured() {
  if (!env.OBJECT_STORAGE_BUCKET || ((!env.OBJECT_STORAGE_ENDPOINT) && (!env.OBJECT_STORAGE_ACCESS_KEY || !env.OBJECT_STORAGE_SECRET_KEY))) {
    throw new AppError(503, "OBJECT_STORAGE_NOT_CONFIGURED", "S3 compatible object storage is not configured");
  }
}

export async function initiateMediaUpload(userId: string, organizationId: string, input: { filename: string; mimeType: string; size: number }) {
  await requireMediaAccess(userId, organizationId, "CREATE_CONTENT");
  assertObjectStorageConfigured();
  try { await storageProvider.ensureBucket(env.OBJECT_STORAGE_BUCKET); }
  catch { throw new AppError(503, "OBJECT_STORAGE_UNAVAILABLE", "The media storage bucket could not be prepared"); }
  const filename = cleanFilename(input.filename);
  const extension = extname(filename).toLowerCase();
  if (input.size < 1 || input.size > env.MEDIA_MAX_FILE_SIZE_BYTES) {
    throw new AppError(413, "MEDIA_SIZE_LIMIT_EXCEEDED", "The media file is empty or exceeds the configured size limit", { maxBytes: String(env.MEDIA_MAX_FILE_SIZE_BYTES) });
  }
  if (!mimeExtensions[input.mimeType] || !mimeExtensions[input.mimeType]?.includes(extension)) {
    throw new AppError(400, "UNSUPPORTED_MEDIA_TYPE", "Only matching JPEG, PNG, WebP, GIF, MP4, MOV, and WebM files are supported");
  }
  const fileSize = BigInt(input.size);
  const id = randomUUID();
  const key = `originals/${organizationId}/${id}/${filename}`;
  const resourceType = input.mimeType.startsWith("image/") ? "IMAGE" : "VIDEO";
  const uploadExpiresAt = new Date(Date.now() + UPLOAD_SESSION_MS);
  const multipart = input.size > 16 * 1024 * 1024;
  const asset = await prisma.$transaction(async (tx) => {
    const currentUsage = await tx.mediaAsset.aggregate({ where: { organizationId, status: { not: "DELETED" } }, _sum: { fileSize: true } });
    if ((currentUsage._sum.fileSize ?? 0n) + fileSize > BigInt(env.MEDIA_ORGANIZATION_QUOTA_BYTES)) {
      throw new AppError(413, "MEDIA_QUOTA_EXCEEDED", "This organization has reached its media storage quota");
    }
    return tx.mediaAsset.create({
      data: {
        id, organizationId, uploadedById: userId, storageProvider: "S3",
        storageBucket: env.OBJECT_STORAGE_BUCKET, storageKey: key,
        originalFilename: filename, mimeType: input.mimeType, resourceType,
        fileSize, status: "PENDING_UPLOAD", uploadExpiresAt,
        unusedExpiresAt: new Date(Date.now() + env.MEDIA_UNUSED_RETENTION_HOURS * 60 * 60 * 1000),
      },
    });
  }, { isolationLevel: "Serializable" });
  try {
    if (multipart) {
      const partCount = Math.ceil(input.size / PART_SIZE);
      if (partCount > MAX_MULTIPART_PARTS) throw new AppError(413, "MEDIA_TOO_LARGE", "This file exceeds the multipart upload limit");
      const uploadId = await storageProvider.createMultipartUpload(env.OBJECT_STORAGE_BUCKET, key, input.mimeType, { assetId: id, organizationId });
      await prisma.mediaAsset.update({ where: { id }, data: { multipartUploadId: uploadId, metadata: { multipartPartSize: PART_SIZE, partCount } } });
      return { assetId: id, status: asset.status, uploadType: "MULTIPART", partSize: PART_SIZE, partCount, expiresAt: uploadExpiresAt.toISOString() };
    }
    const uploadUrl = await storageProvider.createUploadUrl(env.OBJECT_STORAGE_BUCKET, key, input.mimeType, input.size);
    return { assetId: id, status: asset.status, uploadType: "PUT", uploadUrl, expiresAt: uploadExpiresAt.toISOString() };
  } catch (error) {
    await prisma.mediaAsset.delete({ where: { id } }).catch(() => undefined);
    throw error;
  }
}

export async function signMediaUploadParts(userId: string, organizationId: string, assetId: string, partNumbers: number[]) {
  await requireMediaAccess(userId, organizationId, "CREATE_CONTENT");
  assertObjectStorageConfigured();
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, uploadedById: userId, status: "PENDING_UPLOAD" } });
  if (!asset || !asset.multipartUploadId || !asset.uploadExpiresAt || asset.uploadExpiresAt < new Date()) {
    throw new AppError(404, "UPLOAD_SESSION_NOT_FOUND", "The multipart upload session is unavailable or expired");
  }
  const metadata = asset.metadata as { partCount?: number } | null;
  if (!partNumbers.length || partNumbers.length > 100 || partNumbers.some((part) => !Number.isInteger(part) || part < 1 || part > (metadata?.partCount ?? 0))) {
    throw new AppError(400, "INVALID_MULTIPART_PARTS", "Part numbers are invalid");
  }
  const urls = await Promise.all(partNumbers.map(async (partNumber) => ({
    partNumber,
    uploadUrl: await storageProvider.createPartUploadUrl(asset.storageBucket, asset.storageKey, asset.multipartUploadId!, partNumber),
  })));
  return { assetId, parts: urls, expiresAt: asset.uploadExpiresAt.toISOString() };
}

export async function completeMediaUpload(
  userId: string,
  organizationId: string,
  assetId: string,
  parts?: Array<{ partNumber: number; etag: string }>,
) {
  await requireMediaAccess(userId, organizationId, "CREATE_CONTENT");
  assertObjectStorageConfigured();
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, uploadedById: userId, status: "PENDING_UPLOAD" } });
  if (!asset || !asset.uploadExpiresAt || asset.uploadExpiresAt < new Date()) {
    throw new AppError(404, "UPLOAD_SESSION_NOT_FOUND", "The upload session is unavailable or expired");
  }
  if (asset.multipartUploadId) {
    const meta = asset.metadata as { partCount?: number } | null;
    if (!parts || parts.length !== meta?.partCount || parts.some((part) => !/^"?[a-f0-9-]{16,128}"?$/i.test(part.etag))) {
      throw new AppError(400, "INVALID_MULTIPART_COMPLETION", "All uploaded multipart parts and their ETags are required");
    }
    const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    if (sorted.some((part, index) => part.partNumber !== index + 1)) throw new AppError(400, "INVALID_MULTIPART_COMPLETION", "Multipart parts must be consecutive");
    await storageProvider.completeMultipartUpload(asset.storageBucket, asset.storageKey, asset.multipartUploadId, sorted);
  } else if (parts?.length) {
    throw new AppError(400, "INVALID_MULTIPART_COMPLETION", "This upload session is not multipart");
  }
  let stored;
  try {
    stored = await storageProvider.verifyUpload(asset.storageBucket, asset.storageKey);
    if (stored.size !== Number(asset.fileSize)) throw new AppError(400, "MEDIA_SIZE_MISMATCH", "The uploaded object size does not match the authorized size");
    const signature = await storageProvider.readPrefix(asset.storageBucket, asset.storageKey, 32);
    const actualMime = detectMime(signature);
    if (!actualMime || actualMime !== asset.mimeType) throw new AppError(400, "MEDIA_SIGNATURE_MISMATCH", "The uploaded file signature does not match its declared media type");
  } catch (error) {
    if (error instanceof AppError) await storageProvider.deleteObjects(asset.storageBucket, [asset.storageKey]).catch(() => undefined);
    throw error;
  }
  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: "READY", processingStatus: "QUEUED", uploadExpiresAt: null, unusedExpiresAt: new Date(Date.now() + env.MEDIA_UNUSED_RETENTION_HOURS * 60 * 60 * 1000), checksum: stored.etag ?? null } });
  await publishRealtimeEvent(organizationId, "media.status.changed", { assetId, status: "READY", processingStatus: "QUEUED" });
  try { await enqueueMediaProcessing(asset.id, organizationId); }
  catch (error) { console.error("Could not enqueue media derivatives", { assetId, error: error instanceof Error ? error.name : "UNKNOWN" }); }
  return { assetId, status: "READY", processingStatus: "QUEUED" };
}

export async function abortMediaUpload(userId: string, organizationId: string, assetId: string) {
  await requireMediaAccess(userId, organizationId, "CREATE_CONTENT");
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, uploadedById: userId, status: "PENDING_UPLOAD" } });
  if (!asset) throw new AppError(404, "UPLOAD_SESSION_NOT_FOUND", "The upload session was not found");
  if (asset.multipartUploadId) await storageProvider.abortMultipartUpload(asset.storageBucket, asset.storageKey, asset.multipartUploadId);
  await storageProvider.deleteObjects(asset.storageBucket, [asset.storageKey]);
  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: "DELETED", deletedAt: new Date(), uploadExpiresAt: null } });
  return { assetId, status: "DELETED" };
}

export async function retryMediaProcessing(userId: string, organizationId: string, assetId: string) {
  await requireMediaAccess(userId, organizationId, "CREATE_CONTENT");
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, uploadedById: userId, status: "READY", processingStatus: "FAILED" } });
  if (!asset) throw new AppError(404, "RETRYABLE_MEDIA_NOT_FOUND", "No failed media processing task was found");
  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { processingStatus: "QUEUED", processingError: null } });
  try { await enqueueMediaProcessing(asset.id, organizationId); }
  catch (error) { console.error("Could not enqueue media derivative retry", { assetId, error: error instanceof Error ? error.name : "UNKNOWN" }); }
  return { assetId, status: "READY", processingStatus: "QUEUED" };
}

export async function listMedia(userId: string, organizationId: string, options: { query?: string; cursor?: string; limit: number; state?: "unused" | "used" | "processing" | "all" }) {
  await requireOrganizationMember(userId, organizationId);
  const organizationWide = await canViewOrganizationMedia(userId, organizationId);
  const state = options.state ?? "unused";
  const stateFilter: Prisma.MediaAssetWhereInput = state === "unused"
    ? { status: "READY", usedAt: null, content: { none: {} } }
    : state === "used"
      ? { status: "READY", OR: [{ usedAt: { not: null } }, { content: { some: {} } }] }
      : state === "processing"
        ? { OR: [{ status: "PENDING_UPLOAD" }, { status: "READY", processingStatus: { in: ["QUEUED", "PROCESSING", "FAILED"] } }] }
        : { status: { not: "DELETED" } };
  const items = await prisma.mediaAsset.findMany({
    where: {
      organizationId, ...(organizationWide ? {} : { uploadedById: userId }), ...stateFilter,
      ...(options.query ? { originalFilename: { contains: options.query, mode: "insensitive" } } : {}),
    },
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    take: options.limit + 1,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { variants: { where: { variantType: "THUMBNAIL" }, take: 1 }, content: { select: { id: true } } },
  });
  const hasMore = items.length > options.limit;
  const page = items.slice(0, options.limit);
  const response = await Promise.all(page.map(async (asset) => ({
    id: asset.id,
    originalFilename: asset.originalFilename,
    mimeType: asset.mimeType,
    resourceType: asset.resourceType,
    fileSize: Number(asset.fileSize),
    width: asset.width,
    height: asset.height,
    durationSeconds: asset.durationSeconds,
    status: asset.status,
    processingStatus: asset.processingStatus,
    lifecycleState: asset.usedAt || asset.content.length ? "USED" : asset.status === "READY" ? "UNUSED" : "PROCESSING",
    unusedExpiresAt: asset.unusedExpiresAt,
    processingError: asset.processingError,
    createdAt: asset.createdAt,
    thumbnailUrl: asset.variants[0]
      ? await storageProvider.createAccessUrl(asset.variants[0].storageBucket, asset.variants[0].storageKey, 900)
      : null,
  })));
  return { items: response, nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
}

export async function getMediaDetails(userId: string, organizationId: string, assetId: string) {
  const organizationWide = await canViewOrganizationMedia(userId, organizationId);
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, ...(organizationWide ? {} : { uploadedById: userId }), status: { not: "DELETED" } }, include: { variants: true, content: { select: { id: true } } } });
  if (!asset) throw new AppError(404, "MEDIA_NOT_FOUND", "The media asset was not found");
  const thumbnail = asset.variants.find((variant) => variant.variantType === "THUMBNAIL");
  return {
    id: asset.id, originalFilename: asset.originalFilename, mimeType: asset.mimeType,
    resourceType: asset.resourceType, fileSize: Number(asset.fileSize), width: asset.width,
    height: asset.height, durationSeconds: asset.durationSeconds, metadata: asset.metadata,
    status: asset.status, processingStatus: asset.processingStatus, lifecycleState: asset.usedAt || asset.content.length ? "USED" : asset.status === "READY" ? "UNUSED" : "PROCESSING", unusedExpiresAt: asset.unusedExpiresAt, processingError: asset.processingError, createdAt: asset.createdAt,
    thumbnailUrl: thumbnail ? await storageProvider.createAccessUrl(thumbnail.storageBucket, thumbnail.storageKey, 900) : null,
  };
}

export async function requestMediaDeletion(userId: string, organizationId: string, assetId: string) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, ...(membership.organization.ownerUserId === userId || membership.role === "ADMIN" ? {} : { uploadedById: userId }), status: { not: "DELETED" } }, select: { id: true, status: true } });
  if (!asset) throw new AppError(404, "MEDIA_NOT_FOUND", "The media asset was not found");
  const claimed = await prisma.$transaction(async (tx) => {
    const contentRefs = await tx.contentMedia.count({ where: { organizationId, mediaAssetId: assetId } });
    const activeJobs = await tx.publishingJob.count({ where: { organizationId, status: { in: ["PENDING", "SCHEDULED", "PROCESSING", "AWAITING_CONFIRMATION"] }, content: { media: { some: { mediaAssetId: assetId } } } } });
    if (contentRefs || activeJobs) throw new AppError(409, "MEDIA_IN_USE", "This media asset is still referenced by content or publishing jobs");
    return tx.mediaAsset.updateMany({ where: { id: asset.id, organizationId, status: { notIn: ["DELETED", "DELETE_PENDING"] } }, data: { status: "DELETE_PENDING" } });
  }, { isolationLevel: "Serializable" });
  if (!claimed.count) throw new AppError(409, "MEDIA_DELETE_IN_PROGRESS", "This media asset is already being deleted");
  await enqueueMediaDeletion(asset.id, organizationId);
  return { assetId, status: "DELETE_PENDING" };
}

export async function processMediaAsset(assetId: string, organizationId: string) {
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, status: "READY", processingStatus: { in: ["QUEUED", "FAILED"] } } });
  if (!asset) return;
  const claimed = await prisma.mediaAsset.updateMany({ where: { id: asset.id, status: "READY", processingStatus: { in: ["QUEUED", "FAILED"] } }, data: { processingStatus: "PROCESSING", processingError: null } });
  if (!claimed.count) return;
  console.info("Media derivative processing started", { assetId, organizationId, resourceType: asset.resourceType, mimeType: asset.mimeType, fileSize: Number(asset.fileSize), ffprobeConfigured: env.FFPROBE_PATH, ffmpegConfigured: env.FFMPEG_PATH });
  let tempDir: string | undefined;
  try {
    tempDir = await mkdtemp(`${tmpdir()}/media-${asset.id}-`);
    const inputPath = `${tempDir}/source`;
    await storageProvider.downloadToFile(asset.storageBucket, asset.storageKey, inputPath);
    let width: number | null = null;
    let height: number | null = null;
    let durationSeconds: number | null = null;
    let metadata: Record<string, unknown> = {};
    let thumbnail: Uint8Array;
    let thumbType: string;
    let thumbWidth: number;
    let thumbHeight: number;
    if (asset.resourceType === "IMAGE") {
      const original = sharp(inputPath, { limitInputPixels: 100_000_000 });
      const info = await original.clone().rotate().metadata();
      width = info.width ?? null;
      height = info.height ?? null;
      metadata = { format: info.format ?? null, orientation: info.orientation ?? null, channels: info.channels ?? null };
      const output = await original.rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer({ resolveWithObject: true });
      thumbnail = output.data;
      thumbType = "image/webp";
      thumbWidth = output.info.width;
      thumbHeight = output.info.height;
    } else {
      const result = await execFileAsync(env.FFPROBE_PATH, ["-v", "error", "-show_entries", "format=duration,format_name:stream=codec_name,codec_type,width,height,avg_frame_rate", "-of", "json", inputPath], { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
      const probe = JSON.parse(result.stdout) as { format?: { duration?: string; format_name?: string }; streams?: Array<{ codec_name?: string; codec_type?: string; width?: number; height?: number; avg_frame_rate?: string }> };
      const videoStream = probe.streams?.find((stream) => stream.codec_type === "video");
      width = videoStream?.width ?? null;
      height = videoStream?.height ?? null;
      durationSeconds = Number(probe.format?.duration) || null;
      metadata = { container: probe.format?.format_name ?? null, videoCodec: videoStream?.codec_name ?? null, audioCodec: probe.streams?.find((stream) => stream.codec_type === "audio")?.codec_name ?? null, frameRate: videoStream?.avg_frame_rate ?? null };
        const thumbPath = `${tempDir}/thumbnail.jpg`;
        await execFileAsync(env.FFMPEG_PATH, ["-y", "-v", "error", "-ss", String(Math.max(0, (durationSeconds ?? 1) / 3)), "-i", inputPath, "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease", thumbPath], { timeout: 60_000, maxBuffer: 5 * 1024 * 1024 });
        thumbnail = await readFile(thumbPath);
        const thumbInfo = await sharp(thumbnail).metadata();
        thumbWidth = thumbInfo.width ?? 1;
        thumbHeight = thumbInfo.height ?? 1;
        thumbType = "image/jpeg";
    }
    const thumbKey = `thumbnails/${organizationId}/${asset.id}/thumbnail.${thumbType === "image/webp" ? "webp" : "jpg"}`;
    await storageProvider.uploadObject(asset.storageBucket, thumbKey, thumbType, thumbnail);
    const retained = await prisma.$transaction(async (tx) => {
      const transitioned = await tx.mediaAsset.updateMany({ where: { id: asset.id, organizationId, status: "READY", processingStatus: "PROCESSING" }, data: { processingStatus: "READY", width, height, durationSeconds, metadata: metadata as Prisma.InputJsonObject, processingError: null } });
      if (!transitioned.count) return false;
      await tx.mediaVariant.upsert({
        where: { mediaAssetId_variantType: { mediaAssetId: asset.id, variantType: "THUMBNAIL" } },
        update: { storageKey: thumbKey, storageBucket: asset.storageBucket, mimeType: thumbType, fileSize: BigInt(thumbnail.byteLength), width: thumbWidth, height: thumbHeight },
        create: { organizationId, mediaAssetId: asset.id, variantType: "THUMBNAIL", storageBucket: asset.storageBucket, storageKey: thumbKey, mimeType: thumbType, fileSize: BigInt(thumbnail.byteLength), width: thumbWidth, height: thumbHeight },
      });
      return true;
    });
    if (retained) {
      console.info("Media derivative processing completed", { assetId, organizationId, resourceType: asset.resourceType, width, height, durationSeconds, thumbnailMimeType: thumbType, thumbnailBytes: thumbnail.byteLength });
      await publishRealtimeEvent(organizationId, "media.status.changed", { assetId, status: "READY", processingStatus: "READY", width, height, durationSeconds });
    }
    if (!retained) await storageProvider.deleteObjects(asset.storageBucket, [thumbKey]);
  } catch (error) {
    const cause = error instanceof Error ? error : new Error(String(error));
    console.error("Media derivative processing failed", { assetId, organizationId, resourceType: asset.resourceType, mimeType: asset.mimeType, stage: asset.resourceType === "VIDEO" ? "FFPROBE_OR_FFMPEG_OR_STORAGE" : "IMAGE_DERIVATIVE_OR_STORAGE", ffprobeConfigured: env.FFPROBE_PATH, ffmpegConfigured: env.FFMPEG_PATH, errorName: cause.name, errorMessage: cause.message, stack: cause.stack });
    await prisma.mediaAsset.updateMany({ where: { id: asset.id, organizationId, status: "READY", processingStatus: "PROCESSING" }, data: { processingStatus: "FAILED", processingError: cause.message.slice(0, 1000) || "MEDIA_PROCESSING_FAILED" } });
    await publishRealtimeEvent(organizationId, "media.status.changed", { assetId, status: "READY", processingStatus: "FAILED" });
    throw error;
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}

export async function deleteMediaAsset(assetId: string, organizationId: string) {
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, organizationId, status: "DELETE_PENDING" }, include: { variants: true } });
  if (!asset) return;
  if (asset.multipartUploadId) await storageProvider.abortMultipartUpload(asset.storageBucket, asset.storageKey, asset.multipartUploadId).catch(() => undefined);
  await storageProvider.deleteObjects(asset.storageBucket, [asset.storageKey, ...asset.variants.map((variant) => variant.storageKey)]);
  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: "DELETED", deletedAt: new Date() } });
}

export async function cleanupExpiredMediaUploads() {
  const now = new Date();
  const expired = await prisma.mediaAsset.findMany({ where: { status: "PENDING_UPLOAD", uploadExpiresAt: { lt: now } }, take: 500 });
  for (const asset of expired) {
    if (asset.multipartUploadId) {
      await storageProvider.abortMultipartUpload(asset.storageBucket, asset.storageKey, asset.multipartUploadId).catch(() => undefined);
    }
    const claimed = await prisma.mediaAsset.updateMany({ where: { id: asset.id, status: "PENDING_UPLOAD", uploadExpiresAt: { lt: now } }, data: { status: "DELETE_PENDING", uploadExpiresAt: null } });
    if (claimed.count) await enqueueMediaDeletion(asset.id, asset.organizationId);
  }
  const staleProcessingCutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const staleDerivatives = await prisma.mediaAsset.findMany({ where: { status: "READY", processingStatus: "PROCESSING", updatedAt: { lt: staleProcessingCutoff } }, take: 500, select: { id: true, organizationId: true } });
  for (const asset of staleDerivatives) {
    await prisma.mediaAsset.updateMany({ where: { id: asset.id, organizationId: asset.organizationId, status: "READY", processingStatus: "PROCESSING", updatedAt: { lt: staleProcessingCutoff } }, data: { processingStatus: "QUEUED" } });
  }
  const queuedDerivatives = await prisma.mediaAsset.findMany({ where: { status: "READY", processingStatus: "QUEUED" }, take: 500, select: { id: true, organizationId: true } });
  for (const asset of queuedDerivatives) await enqueueMediaProcessing(asset.id, asset.organizationId);
  const expiredUnusedWhere: Prisma.MediaAssetWhereInput = { status: "READY", usedAt: null, unusedExpiresAt: { lt: now }, content: { none: {} }, OR: [{ processingStatus: { not: "PROCESSING" } }, { processingStatus: "PROCESSING", updatedAt: { lt: staleProcessingCutoff } }] };
  const expiredUnused = await prisma.mediaAsset.findMany({ where: expiredUnusedWhere, take: 500, select: { id: true, organizationId: true } });
  for (const asset of expiredUnused) {
    const claimed = await prisma.$transaction(async (tx) => tx.mediaAsset.updateMany({ where: { ...expiredUnusedWhere, id: asset.id }, data: { status: "DELETE_PENDING" } }), { isolationLevel: "Serializable" });
    if (claimed.count) await enqueueMediaDeletion(asset.id, asset.organizationId);
  }
  const pendingDeletes = await prisma.mediaAsset.findMany({ where: { status: "DELETE_PENDING" }, take: 500, select: { id: true, organizationId: true } });
  for (const asset of pendingDeletes) await enqueueMediaDeletion(asset.id, asset.organizationId);
}
