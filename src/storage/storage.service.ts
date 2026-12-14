import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

export interface UploadResult {
  url: string;
  key: string;
  bucket: string;
  size?: number;
  mimeType?: string;
}

export interface UploadedImageFile {
  fieldname?: string;
  originalname: string;
  encoding?: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3Client: S3Client | null = null;
  private readonly bucketName: string;
  private readonly publicUrl: string;

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {
    const accountId = this.configService.get<string>('R2_ACCOUNT_ID');
    const accessKeyId = this.configService.get<string>('R2_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>(
      'R2_SECRET_ACCESS_KEY',
    );
    this.bucketName =
      this.configService.get<string>('R2_BUCKET_NAME') || 'tuition-saas';
    const rawPublicUrl =
      this.configService.get<string>('R2_PUBLIC_URL') ||
      'https://pub-f17818466e4646e8aae1bf24d363f534.r2.dev';
    this.publicUrl = rawPublicUrl.replace(/\/$/, '');

    if (accountId && accessKeyId && secretAccessKey) {
      // Cloudflare R2 standard S3 endpoint format: https://<account_id>.r2.cloudflarestorage.com
      const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
      this.s3Client = new S3Client({
        region: 'auto',
        endpoint,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      });
      this.logger.log(
        `Cloudflare R2 Storage initialized for bucket "${this.bucketName}" at ${endpoint}`,
      );
    } else {
      this.logger.warn(
        'Cloudflare R2 credentials not fully provided; storage service running in offline mode',
      );
    }
  }

  async onModuleInit(): Promise<void> {
    if (!this.s3Client) return;
    try {
      await this.s3Client.send(
        new PutBucketCorsCommand({
          Bucket: this.bucketName,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: ['*'],
                AllowedMethods: ['GET', 'HEAD'],
                AllowedHeaders: ['*'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
      this.logger.log(`Verified R2 CORS policy for bucket "${this.bucketName}"`);
    } catch (err) {
      this.logger.debug(
        `Skipping automatic R2 PutBucketCors (configure in Cloudflare Dashboard if needed): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async getPublicObject(
    keyOrUrl: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    if (!this.s3Client) {
      throw new InternalServerErrorException(
        'Cloudflare R2 Storage client is not configured',
      );
    }
    const key = this.getObjectKey(keyOrUrl).replace(/^\/+/, '');
    if (!key || key.includes('..')) {
      throw new BadRequestException('Invalid storage key');
    }
    try {
      const res = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      const bytes = await res.Body?.transformToByteArray();
      if (!bytes) {
        throw new NotFoundException('File not found');
      }
      return {
        body: Buffer.from(bytes),
        contentType: res.ContentType || 'application/octet-stream',
      };
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new NotFoundException('File not found');
    }
  }

  /**
   * Upload an in-memory file buffer (from Multer) to Cloudflare R2.
   */
  async uploadFile(
    file: UploadedImageFile,
    folder = 'uploads',
  ): Promise<UploadResult> {
    if (!this.s3Client) {
      throw new InternalServerErrorException(
        'Cloudflare R2 Storage client is not configured',
      );
    }

    if (!file || !file.buffer) {
      throw new BadRequestException('No file provided for upload');
    }

    const isLogoUpload = folder === 'logos' || folder.endsWith('/logos');
    if (isLogoUpload && file.size > 2 * 1024 * 1024) {
      throw new BadRequestException('Logo file size must not exceed 2 MB');
    }

    const ext = this.getExtension(file.originalname, file.mimetype).toLowerCase();
    const mimeByExtension: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      svg: 'image/svg+xml',
    };
    const imageMime = mimeByExtension[ext];
    const isImage = typeof imageMime === 'string' && this.isSupportedImage(file.buffer, imageMime);
    if (isLogoUpload && !isImage) {
      throw new BadRequestException(
        'Logo must be a valid PNG, JPG/JPEG, SVG, or WebP image',
      );
    }
    if (!isImage && !this.isSupportedDocument(file.buffer, ext)) {
      throw new BadRequestException('File contents do not match a supported upload type');
    }
    const storedMime = isImage ? imageMime : 'application/octet-stream';
    const key = `${folder}/${Date.now()}-${randomUUID()}.${ext}`;

    try {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Body: file.buffer,
          ContentType: storedMime,
          ContentDisposition: isImage ? undefined : 'attachment',
        }),
      );

      const url = `${this.publicUrl}/${key}`;
      this.logger.log(`Uploaded file to R2: ${key} -> ${url}`);

      return {
        url,
        key,
        bucket: this.bucketName,
        size: file.size,
        mimeType: storedMime,
      };
    } catch (err) {
      this.logger.error(`Failed to upload file to R2 key ${key}:`, err);
      throw new InternalServerErrorException(
        `Failed to upload image to storage: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Upload a base64 Data URL (e.g. "data:image/png;base64,...") to Cloudflare R2.
   */
  async uploadBase64(
    base64Data: string,
    folder = 'uploads',
    filenamePrefix = 'image',
  ): Promise<UploadResult> {
    if (!this.s3Client) {
      throw new InternalServerErrorException(
        'Cloudflare R2 Storage client is not configured',
      );
    }

    if (!base64Data || typeof base64Data !== 'string') {
      throw new BadRequestException('Invalid base64 image data');
    }

    // Parse mime type and payload from data url: "data:image/png;base64,iVBORw0KGgo..."
    let mimeType = 'image/png';
    let rawBase64 = base64Data;

    const matches = base64Data.match(/^data:([a-zA-Z0-9/+-]+);base64,(.+)$/);
    if (matches && matches.length === 3) {
      mimeType = matches[1];
      rawBase64 = matches[2];
    }

    const isLogoUpload = folder === 'logos' || folder.endsWith('/logos');
    const maxBytes = isLogoUpload ? 2 * 1024 * 1024 : 10 * 1024 * 1024;
    const buffer = Buffer.from(rawBase64, 'base64');
    if (!/^[A-Za-z0-9_-]+$/.test(filenamePrefix) || buffer.length === 0) {
      throw new BadRequestException('Invalid image or file name');
    }
    if (buffer.length > maxBytes) {
      throw new BadRequestException(
        isLogoUpload
          ? 'Logo file size must not exceed 2 MB'
          : 'File size must not exceed 10 MB',
      );
    }
    if (!this.isSupportedImage(buffer, mimeType)) {
      throw new BadRequestException(
        isLogoUpload
          ? 'Logo must be a valid PNG, JPG/JPEG, SVG, or WebP image'
          : 'Invalid or unsupported image type',
      );
    }
    const ext = this.mimeToExtension(mimeType);
    const key = `${folder}/${filenamePrefix}-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;

    try {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Body: buffer,
          ContentType: mimeType,
        }),
      );

      const url = `${this.publicUrl}/${key}`;
      this.logger.log(`Uploaded base64 image to R2: ${key} -> ${url}`);

      return {
        url,
        key,
        bucket: this.bucketName,
        size: buffer.length,
        mimeType,
      };
    } catch (err) {
      this.logger.error(`Failed to upload base64 to R2 key ${key}:`, err);
      throw new InternalServerErrorException(
        `Failed to upload base64 image to storage: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Delete an object from Cloudflare R2 by key or full URL.
   */
  getObjectKey(keyOrUrl: string): string {
    const publicPrefix = this.publicUrl + '/';
    return keyOrUrl.startsWith(publicPrefix) ? keyOrUrl.slice(publicPrefix.length) : keyOrUrl;
  }

  async deleteFile(keyOrUrl: string): Promise<boolean> {
    if (!this.s3Client) return false;

    const key = this.getObjectKey(keyOrUrl);

    try {
      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      this.logger.log(`Deleted object from R2: ${key}`);
      return true;
    } catch (err) {
      this.logger.warn(`Failed to delete object from R2: ${key}`, err);
      return false;
    }
  }

  private isSupportedDocument(buffer: Buffer, extension: string): boolean {
    if (extension === 'pdf') return buffer.toString('ascii', 0, 5) === '%PDF-';
    if (extension === 'doc') {
      return buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
    }
    if (extension === 'zip' || extension === 'docx') {
      const magic = buffer.subarray(0, 4).toString('hex');
      return magic === '504b0304' || magic === '504b0506';
    }
    return false;
  }

  private isSupportedImage(buffer: Buffer, mimeType: string): boolean {
    const normalized = mimeType.toLowerCase();
    if (normalized === 'image/svg+xml') {
      const text = buffer.toString('utf8', 0, Math.min(buffer.length, 1024)).trimStart();
      return text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'));
    }
    const imageSignatures: Record<string, boolean> = {
      'image/png': buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
      'image/jpeg': buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
      'image/jpg': buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
      'image/webp': buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
    };
    return imageSignatures[normalized] === true;
  }

  private getExtension(filename: string, mimetype?: string): string {
    const fromFilename = filename.split('.').pop()?.toLowerCase();
    if (fromFilename && fromFilename.length <= 5) {
      return fromFilename;
    }
    return mimetype ? this.mimeToExtension(mimetype) : 'jpg';
  }

  private mimeToExtension(mime: string): string {
    switch (mime.toLowerCase()) {
      case 'application/pdf':
        return 'pdf';
      case 'application/zip':
      case 'application/x-zip-compressed':
        return 'zip';
      case 'application/msword':
        return 'doc';
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return 'docx';
      case 'application/vnd.ms-powerpoint':
        return 'ppt';
      case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
        return 'pptx';
      case 'application/vnd.ms-excel':
        return 'xls';
      case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        return 'xlsx';
      case 'text/csv':
        return 'csv';
      case 'text/plain':
        return 'txt';
      case 'image/png':
        return 'png';
      case 'image/jpeg':
      case 'image/jpg':
        return 'jpg';
      case 'image/webp':
        return 'webp';
      case 'image/svg+xml':
        return 'svg';
      case 'image/gif':
        return 'gif';
      default:
        return 'bin';
    }
  }
}
