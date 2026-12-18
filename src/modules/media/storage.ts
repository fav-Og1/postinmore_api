import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  CreateBucketCommand,
  GetObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { env } from "../../config/env.js";

export interface StoredMetadata {
  size: number;
  contentType?: string;
  etag?: string;
}

export interface StorageProvider {
  ensureBucket(bucket: string): Promise<void>;
  createUploadUrl(bucket: string, key: string, mimeType: string, size: number): Promise<string>;
  createMultipartUpload(bucket: string, key: string, mimeType: string, metadata: Record<string, string>): Promise<string>;
  createPartUploadUrl(bucket: string, key: string, uploadId: string, partNumber: number): Promise<string>;
  completeMultipartUpload(bucket: string, key: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>): Promise<void>;
  abortMultipartUpload(bucket: string, key: string, uploadId: string): Promise<void>;
  verifyUpload(bucket: string, key: string): Promise<StoredMetadata>;
  readPrefix(bucket: string, key: string, size: number): Promise<Uint8Array>;
  readObject(bucket: string, key: string): Promise<Uint8Array>;
  downloadToFile(bucket: string, key: string, path: string): Promise<void>;
  uploadObject(bucket: string, key: string, mimeType: string, body: Uint8Array): Promise<void>;
  createAccessUrl(bucket: string, key: string, expiresInSeconds: number): Promise<string>;
  deleteObjects(bucket: string, keys: string[]): Promise<void>;
}

export class S3StorageProvider implements StorageProvider {
  private readonly client = new S3Client({
    region: env.OBJECT_STORAGE_REGION,
    // Browser PUT uploads use a presigned URL. Optional SDK-added checksums can
    // be signed as an empty-body checksum, which does not match the uploaded file
    // and is not consistently supported by S3-compatible stores such as SeaweedFS.
    requestChecksumCalculation: "WHEN_REQUIRED",
    ...(env.OBJECT_STORAGE_ENDPOINT ? { endpoint: env.OBJECT_STORAGE_ENDPOINT } : {}),
    forcePathStyle: env.OBJECT_STORAGE_FORCE_PATH_STYLE.toLowerCase() === "true",
    ...(env.OBJECT_STORAGE_ACCESS_KEY && env.OBJECT_STORAGE_SECRET_KEY
      ? { credentials: { accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY, secretAccessKey: env.OBJECT_STORAGE_SECRET_KEY } }
      : {}),
  });
  private bucketSetup = new Map<string, Promise<void>>();

  async ensureBucket(bucket: string) {
    const existing = this.bucketSetup.get(bucket);
    if (existing) return existing;

    const setup = (async () => {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
        return;
      } catch (error) {
        const name = (error as { name?: string }).name;
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

        // Only treat an explicit missing-bucket response as permission to create.
        // A 403 or other error may indicate incorrect credentials or permissions.
        if (status !== 404 && name !== "NotFound" && name !== "NoSuchBucket") {
          throw error;
        }
      }

      if (env.OBJECT_STORAGE_AUTO_CREATE_BUCKET.toLowerCase() !== "true") {
        throw new Error(`Object storage bucket "${bucket}" does not exist and automatic creation is disabled`);
      }

      try {
        await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch {
        // Another API instance may have created the bucket concurrently.
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      }
    })();

    this.bucketSetup.set(bucket, setup);

    try {
      await setup;
    } catch (error) {
      this.bucketSetup.delete(bucket);
      throw error;
    }
  }


  async createUploadUrl(bucket: string, key: string, mimeType: string, size: number) {
    return getSignedUrl(this.client, new PutObjectCommand({
      Bucket: bucket, Key: key, ContentType: mimeType, ContentLength: size,
    }), { expiresIn: 3600 });
  }

  async createMultipartUpload(bucket: string, key: string, mimeType: string, metadata: Record<string, string>) {
    const result = await this.client.send(new CreateMultipartUploadCommand({
      Bucket: bucket, Key: key, ContentType: mimeType, Metadata: metadata,
    }));
    if (!result.UploadId) throw new Error("Object storage did not return a multipart upload ID");
    return result.UploadId;
  }

  createPartUploadUrl(bucket: string, key: string, uploadId: string, partNumber: number) {
    return getSignedUrl(this.client, new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn: 900 });
  }

  async completeMultipartUpload(bucket: string, key: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>) {
    await this.client.send(new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
    }));
  }

  async abortMultipartUpload(bucket: string, key: string, uploadId: string) {
    await this.client.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
  }

  async verifyUpload(bucket: string, key: string): Promise<StoredMetadata> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    if (result.ContentLength === undefined) throw new Error("Uploaded object has no content length");
    return {
      size: result.ContentLength,
      ...(result.ContentType ? { contentType: result.ContentType } : {}),
      ...(result.ETag ? { etag: result.ETag } : {}),
    };
  }

  async readPrefix(bucket: string, key: string, size: number) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${Math.max(0, size - 1)}` }));
    if (!result.Body) return new Uint8Array();
    return result.Body.transformToByteArray();
  }

  async readObject(bucket: string, key: string) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!result.Body) throw new Error("Object storage returned an empty body");
    return result.Body.transformToByteArray();
  }

  async downloadToFile(bucket: string, key: string, path: string) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!result.Body || !("pipe" in result.Body)) throw new Error("Object storage returned a non-streaming body");
    await pipeline(result.Body as Readable, createWriteStream(path, { flags: "wx", mode: 0o600 }));
  }

  async uploadObject(bucket: string, key: string, mimeType: string, body: Uint8Array) {
    await this.client.send(new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: mimeType, ContentLength: body.byteLength, Body: body }));
  }

  createAccessUrl(bucket: string, key: string, expiresInSeconds: number) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: expiresInSeconds });
  }

  async deleteObjects(bucket: string, keys: string[]) {
    if (!keys.length) return;
    await this.client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
  }
}

export const storageProvider: StorageProvider = new S3StorageProvider();
