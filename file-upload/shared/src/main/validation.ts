import {StorageFileMetadata} from './storage-adapter.js';
import {DB_Asset} from './types.js';


export type FileValidator = (metadata: StorageFileMetadata, asset: DB_Asset, fileBuffer: Buffer) => Promise<FileValidationResult | undefined>;

export type FileValidationResult = {
	ext: string;
	mime: string;
};

export type FileValidationConfig = {
	allowedMimeTypes?: string[];
	minSize?: number;
	maxSize?: number;
	validator?: FileValidator;
	/**
	 * An upload with the same bytes as a validated asset reuses that asset. Answer `false` to keep them apart,
	 * for example when they belong to different tenants. Without it, every identical upload is reused.
	 */
	canReuse?: (existing: DB_Asset, pending: DB_Asset) => boolean;
};
