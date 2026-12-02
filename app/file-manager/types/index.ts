export type FolderKind = "public" | "custom" | "customer";

export interface FolderItem {
  id: string;
  name: string;
  displayName: string;
  fileCount: number;
  isPublic: boolean;
  kind: FolderKind;
  customerId?: string;
  isLocked?: boolean;
  subtitle?: string | null;
  totalBytes?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface FileItem {
  id: string;
  name: string;
  displayName?: string | null;
  folder: string;
  folderLabel?: string;
  source: "storage" | "customer";
  customerId?: string | null;
  isLocked?: boolean;
  bucket?: string;
  storagePath?: string;
  directUrl?: string | null;
  size: number;
  mimetype: string;
  url: string;
  createdAt: string;
  updatedAt: string;
}

export interface StorageStats {
  totalFiles: number;
  totalSize: number;
  totalFolders: number;
  formattedTotalSize: string;
  storeFiles?: number;
  customerFiles?: number;
  storeFolderCount?: number;
  customerFolderCount?: number;
  customerWithDocsCount?: number;
}

export interface FileManagerOverview {
  storeId: string;
  folders: FolderItem[];
  stats: StorageStats;
}

export interface PaginatedFilesResult {
  files: FileItem[];
  totalCount: number;
  hasMore: boolean;
}

export interface FileActionRef {
  id?: string;
  name: string;
  folder: string;
  source?: "storage" | "customer";
  customerId?: string | null;
  url?: string;
  directUrl?: string | null;
  storagePath?: string;
  displayName?: string | null;
}

export interface UploadProgressItem {
  id: string;
  file: File;
  name: string;
  originalSize: number;
  compressedSize?: number;
  savingsPercentage?: number;
  previewUrl?: string;
  status: "idle" | "compressing" | "uploading" | "done" | "error";
  error?: string;
}

export const CUSTOMER_FOLDER_PREFIX = "customer:";

export function isCustomerFolder(folderName: string): boolean {
  return folderName.startsWith(CUSTOMER_FOLDER_PREFIX);
}

export function getCustomerIdFromFolder(folderName: string): string | null {
  if (!isCustomerFolder(folderName)) return null;
  const id = folderName.slice(CUSTOMER_FOLDER_PREFIX.length).trim();
  return id || null;
}

export function formatFolderDisplayName(folderName: string): string {
  if (folderName === "public") return "public";
  return folderName
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatStorageBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
