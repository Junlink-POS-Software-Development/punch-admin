"use client";

import { createClient } from "@/lib/supabase/client";
import {
  FolderItem,
  FileItem,
  FileManagerOverview,
  PaginatedFilesResult,
  StorageStats,
  formatFolderDisplayName,
  formatStorageBytes,
  getCustomerIdFromFolder,
  isCustomerFolder,
} from "../types";
import {
  getFileManagerOverviewFallback,
  listFilesPaginatedFallback,
} from "@/app/actions/fileManager";

export const FILE_PAGE_SIZE = 60;

function isMissingRpcError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist")
  );
}

export async function fetchFileManagerOverview(
  storeId: string
): Promise<FileManagerOverview> {
  const supabase = createClient();

  const { data, error } = await supabase.rpc("get_store_file_manager_overview", {
    p_store_id: storeId,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await getFileManagerOverviewFallback(storeId);
      if (!fb.success || !fb.data) {
        throw new Error(fb.error || "Failed to load File Manager overview");
      }
      return fb.data;
    }
    throw new Error(error.message || "Failed to load File Manager overview");
  }

  const rawStoreFolders: any[] = Array.isArray(data?.storeFolders)
    ? data.storeFolders
    : [];
  const rawCustomerFolders: any[] = Array.isArray(data?.customerFolders)
    ? data.customerFolders
    : [];
  const rawStats = data?.stats || {};

  const storeFolders: FolderItem[] = rawStoreFolders.map((f) => {
    const isPublic = Boolean(f.isPublic || f.name === "public");
    return {
      id: f.id || f.name,
      name: f.name,
      displayName: formatFolderDisplayName(f.name),
      fileCount: Number(f.fileCount || 0),
      totalBytes: Number(f.totalBytes || 0),
      isPublic,
      kind: isPublic ? "public" : "custom",
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    };
  });

  const customerFolders: FolderItem[] = rawCustomerFolders.map((c) => ({
    id: c.id,
    name: c.name,
    displayName: c.displayName || "Unnamed Customer",
    subtitle: c.subtitle || null,
    fileCount: Number(c.fileCount || 0),
    isPublic: false,
    kind: "customer",
    customerId: c.customerId,
    isLocked: Boolean(c.isLocked),
    createdAt: c.createdAt,
  }));

  const totalSize = Number(rawStats.totalBytes || 0);
  const stats: StorageStats = {
    totalFiles: Number(rawStats.totalFiles || 0),
    totalSize,
    totalFolders: Number(rawStats.totalFolders || storeFolders.length),
    formattedTotalSize: formatStorageBytes(totalSize),
    storeFiles: Number(rawStats.storeFiles || 0),
    customerFiles: Number(rawStats.customerFiles || 0),
    storeFolderCount: Number(rawStats.storeFolderCount || storeFolders.length),
    customerFolderCount: Number(
      rawStats.customerFolderCount || customerFolders.length
    ),
    customerWithDocsCount: Number(rawStats.customerWithDocsCount || 0),
  };

  return {
    storeId,
    folders: [...storeFolders, ...customerFolders],
    stats,
  };
}

export async function fetchFilesPage(params: {
  storeId: string;
  folderName: string;
  search?: string;
  searchAllFolders?: boolean;
  limit?: number;
  offset?: number;
}): Promise<PaginatedFilesResult> {
  const supabase = createClient();
  const limit = params.limit ?? FILE_PAGE_SIZE;
  const offset = params.offset ?? 0;
  const trimmedSearch = (params.search || "").trim();

  const isGlobalSearch = Boolean(params.searchAllFolders && trimmedSearch);
  const isCust = !isGlobalSearch && isCustomerFolder(params.folderName);
  const customerId = isCust
    ? getCustomerIdFromFolder(params.folderName)
    : null;

  const folderKind = isGlobalSearch ? "all" : isCust ? "customer" : "storage";

  const { data, error } = await supabase.rpc("list_store_files_paginated", {
    p_store_id: params.storeId,
    p_folder_kind: folderKind,
    p_folder_name: folderKind === "storage" ? params.folderName : "public",
    p_customer_id: customerId,
    p_search: trimmedSearch || null,
    p_limit: limit,
    p_offset: offset,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      const fb = await listFilesPaginatedFallback({
        targetStoreId: params.storeId,
        folderName: params.folderName,
        search: trimmedSearch,
        searchAllFolders: params.searchAllFolders,
        limit,
        offset,
      });
      if (!fb.success || !fb.data) {
        throw new Error(fb.error || "Failed to list files");
      }
      return fb.data;
    }
    throw new Error(error.message || "Failed to list files");
  }

  const rawFiles: any[] = Array.isArray(data?.files) ? data.files : [];

  const files: FileItem[] = rawFiles.map((row) => {
    const bucket =
      row.bucket ||
      (row.source === "customer" ? "customer-documents" : "file-manager");
    let url: string = row.directUrl || "";

    if (!url && row.storagePath) {
      url = supabase.storage.from(bucket).getPublicUrl(row.storagePath)
        .data.publicUrl;
    }

    if (
      url &&
      row.updatedAt &&
      row.createdAt &&
      row.updatedAt !== row.createdAt
    ) {
      const updatedMs = new Date(row.updatedAt).getTime();
      if (!isNaN(updatedMs) && !url.includes("?v=")) {
        url = `${url}${url.includes("?") ? "&" : "?"}v=${updatedMs}`;
      }
    }

    return {
      id: row.id,
      name: row.name,
      displayName: row.displayName || null,
      folder: row.folder,
      folderLabel:
        row.folderLabel ||
        (row.source === "storage"
          ? formatFolderDisplayName(row.folder)
          : row.folder),
      source: row.source === "customer" ? "customer" : "storage",
      customerId: row.customerId || null,
      isLocked: Boolean(row.isLocked),
      bucket,
      storagePath: row.storagePath || "",
      directUrl: row.directUrl || null,
      size: Number(row.size || 0),
      mimetype: row.mimetype || "image/webp",
      url,
      createdAt: row.createdAt || new Date().toISOString(),
      updatedAt: row.updatedAt || new Date().toISOString(),
    };
  });

  return {
    files,
    totalCount: Number(data?.totalCount || files.length),
    hasMore: Boolean(data?.hasMore),
  };
}
