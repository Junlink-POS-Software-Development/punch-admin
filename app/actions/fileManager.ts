"use server";

import { createClient as createServerClient } from "@/lib/supabase/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import {
  FolderItem,
  FileItem,
  StorageStats,
  FileActionRef,
  FileManagerOverview,
  PaginatedFilesResult,
  isCustomerFolder,
  getCustomerIdFromFolder,
  formatFolderDisplayName,
  formatStorageBytes,
  CUSTOMER_FOLDER_PREFIX,
} from "@/app/file-manager/types";

const STORE_BUCKET = "file-manager";
const CUSTOMER_BUCKET = "customer-documents";
const CONCURRENCY_LIMIT = 10;

function getAdminStorageClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  return createSupabaseClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkRes = await Promise.all(chunk.map(worker));
    results.push(...chunkRes);
  }
  return results;
}

function extractCustomerStoragePath(url: string): string | null {
  try {
    const clean = url.split("?")[0];
    const marker = `/${CUSTOMER_BUCKET}/`;
    const idx = clean.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(clean.slice(idx + marker.length));
  } catch {
    return null;
  }
}

function stripTimestampPrefix(name: string): string {
  const parts = name.split("_");
  if (parts.length > 1 && !isNaN(Number(parts[0]))) {
    return parts.slice(1).join("_");
  }
  return name;
}

/**
 * Strictly validates that the authenticated admin user owns or co-manages
 * the requested targetStoreId (enforcing store partitioning across multi-store admins).
 */
export async function verifyAdminStoreAccess(targetStoreId: string): Promise<{
  success: boolean;
  storeId?: string;
  userId?: string;
  error?: string;
}> {
  if (!targetStoreId) {
    return { success: false, error: "A target store must be selected." };
  }

  try {
    const supabase = await createServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Not authenticated. Please log in." };
    }

    const admin = getAdminStorageClient();
    const { data: storeData, error: storeErr } = await admin
      .from("stores")
      .select("store_id, user_id, co_admins")
      .eq("store_id", targetStoreId)
      .single();

    if (storeErr || !storeData) {
      return { success: false, error: "Store not found." };
    }

    const isOwner = storeData.user_id === user.id;
    const isCoAdmin =
      Array.isArray(storeData.co_admins) && storeData.co_admins.includes(user.id);

    if (!isOwner && !isCoAdmin) {
      return {
        success: false,
        error:
          "Unauthorized: You do not have admin access to this store's files.",
      };
    }

    return {
      success: true,
      storeId: storeData.store_id,
      userId: user.id,
    };
  } catch (err: any) {
    console.error("Failed to verify admin store access:", err);
    return {
      success: false,
      error: err.message || "Failed to verify store access",
    };
  }
}

export async function getFileManagerOverviewFallback(
  targetStoreId: string
): Promise<{
  success: boolean;
  data?: FileManagerOverview;
  error?: string;
}> {
  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  try {
    const [rootRes, customersRes] = await Promise.all([
      admin.storage.from(STORE_BUCKET).list(storeId, {
        limit: 500,
        sortBy: { column: "name", order: "asc" },
      }),
      admin
        .from("customers")
        .select(
          "id, full_name, phone_number, documents, document_metadata, created_at"
        )
        .eq("store_id", storeId)
        .order("full_name", { ascending: true }),
    ]);

    if (rootRes.error) throw rootRes.error;

    const folderNames = new Set<string>(["public"]);
    (rootRes.data || []).forEach((item) => {
      if (item.name && item.name !== ".keep" && !item.name.includes(".")) {
        folderNames.add(item.name);
      }
    });

    let storeFiles = 0;
    let storeBytes = 0;

    const storeFolders = await runInBatches(
      Array.from(folderNames),
      CONCURRENCY_LIMIT,
      async (folder): Promise<FolderItem> => {
        const { data: files } = await admin.storage
          .from(STORE_BUCKET)
          .list(`${storeId}/${folder}`, { limit: 1000 });

        const realFiles = (files || []).filter(
          (f) => f.name && f.name !== ".keep"
        );
        let folderBytes = 0;
        for (const f of realFiles) {
          folderBytes += Number(f.metadata?.size || 0);
        }
        storeFiles += realFiles.length;
        storeBytes += folderBytes;

        const isPublic = folder === "public";
        return {
          id: folder,
          name: folder,
          displayName: formatFolderDisplayName(folder),
          fileCount: realFiles.length,
          totalBytes: folderBytes,
          isPublic,
          kind: isPublic ? "public" : "custom",
        };
      }
    );

    storeFolders.sort((a, b) => {
      if (a.isPublic) return -1;
      if (b.isPublic) return 1;
      return a.displayName.localeCompare(b.displayName);
    });

    let customerFiles = 0;
    let customerWithDocsCount = 0;
    const customerFolders: FolderItem[] = (customersRes.data || []).map(
      (c: any) => {
        const docCount = Array.isArray(c.documents) ? c.documents.length : 0;
        customerFiles += docCount;
        if (docCount > 0) customerWithDocsCount++;

        return {
          id: `${CUSTOMER_FOLDER_PREFIX}${c.id}`,
          name: `${CUSTOMER_FOLDER_PREFIX}${c.id}`,
          displayName: c.full_name,
          subtitle: c.phone_number || null,
          fileCount: docCount,
          isPublic: false,
          kind: "customer",
          customerId: c.id,
          isLocked: Boolean(c.document_metadata?.isLocked),
          createdAt: c.created_at,
        };
      }
    );

    const totalFiles = storeFiles + customerFiles;
    const stats: StorageStats = {
      totalFiles,
      totalSize: storeBytes,
      totalFolders: storeFolders.length + customerWithDocsCount,
      formattedTotalSize: formatStorageBytes(storeBytes),
      storeFiles,
      customerFiles,
      storeFolderCount: storeFolders.length,
      customerFolderCount: customerFolders.length,
      customerWithDocsCount,
    };

    return {
      success: true,
      data: {
        storeId,
        folders: [...storeFolders, ...customerFolders],
        stats,
      },
    };
  } catch (err: any) {
    console.error("Admin overview fallback error:", err);
    return { success: false, error: err.message || "Failed to load overview" };
  }
}

export async function listFilesPaginatedFallback(params: {
  targetStoreId: string;
  folderName: string;
  search?: string;
  searchAllFolders?: boolean;
  limit?: number;
  offset?: number;
}): Promise<{
  success: boolean;
  data?: PaginatedFilesResult;
  error?: string;
}> {
  const ctx = await verifyAdminStoreAccess(params.targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();
  const limit = Math.max(1, Math.min(params.limit ?? 60, 200));
  const offset = Math.max(0, params.offset ?? 0);
  const q = (params.search || "").trim().toLowerCase();

  try {
    let allMatched: FileItem[] = [];

    if (params.searchAllFolders && q) {
      const [rootRes, customersRes] = await Promise.all([
        admin.storage.from(STORE_BUCKET).list(storeId, { limit: 500 }),
        admin
          .from("customers")
          .select("id, full_name, documents, document_metadata, created_at")
          .eq("store_id", storeId),
      ]);

      const folderNames = new Set<string>(["public"]);
      (rootRes.data || []).forEach((item) => {
        if (item.name && item.name !== ".keep" && !item.name.includes(".")) {
          folderNames.add(item.name);
        }
      });

      const folderArrays = await runInBatches(
        Array.from(folderNames),
        CONCURRENCY_LIMIT,
        async (folder) => {
          const { data: items } = await admin.storage
            .from(STORE_BUCKET)
            .list(`${storeId}/${folder}`, {
              limit: 500,
              sortBy: { column: "created_at", order: "desc" },
            });

          const matched: FileItem[] = [];
          for (const item of items || []) {
            if (!item.name || item.name === ".keep") continue;
            if (
              !item.name.toLowerCase().includes(q) &&
              !folder.toLowerCase().includes(q)
            ) {
              continue;
            }
            const storagePath = `${storeId}/${folder}/${item.name}`;
            const {
              data: { publicUrl },
            } = admin.storage.from(STORE_BUCKET).getPublicUrl(storagePath);

            matched.push({
              id: item.id || `${folder}_${item.name}`,
              name: item.name,
              folder,
              folderLabel: formatFolderDisplayName(folder),
              source: "storage",
              bucket: STORE_BUCKET,
              storagePath,
              size: Number(item.metadata?.size || 0),
              mimetype: item.metadata?.mimetype || "image/webp",
              url: publicUrl,
              createdAt: item.created_at || new Date().toISOString(),
              updatedAt: item.updated_at || new Date().toISOString(),
            });
          }
          return matched;
        }
      );

      const customerMatches: FileItem[] = [];
      for (const c of customersRes.data || []) {
        const docs: string[] = Array.isArray(c.documents) ? c.documents : [];
        const fileNames: Record<string, string> =
          c.document_metadata?.fileNames || {};
        const isLocked = Boolean(c.document_metadata?.isLocked);

        docs.forEach((docUrl, idx) => {
          const clean = docUrl.split("?")[0];
          const rawName = clean.split("/").pop() || `document_${idx + 1}.webp`;
          const customLabel = fileNames[docUrl] || null;
          const searchable =
            `${c.full_name} ${customLabel || ""} ${rawName}`.toLowerCase();
          if (!searchable.includes(q)) return;

          customerMatches.push({
            id: `custdoc:${c.id}:${idx}:${rawName}`,
            name: rawName,
            displayName: customLabel,
            folder: `${CUSTOMER_FOLDER_PREFIX}${c.id}`,
            folderLabel: c.full_name,
            source: "customer",
            customerId: c.id,
            isLocked,
            bucket: CUSTOMER_BUCKET,
            storagePath: extractCustomerStoragePath(docUrl) || "",
            directUrl: docUrl,
            size: 0,
            mimetype: "image/webp",
            url: docUrl,
            createdAt: c.created_at || new Date().toISOString(),
            updatedAt: c.created_at || new Date().toISOString(),
          });
        });
      }

      allMatched = [...folderArrays.flat(), ...customerMatches];
    } else if (isCustomerFolder(params.folderName)) {
      const customerId = getCustomerIdFromFolder(params.folderName);
      if (!customerId) {
        return {
          success: true,
          data: { files: [], totalCount: 0, hasMore: false },
        };
      }

      const { data: c, error: cErr } = await admin
        .from("customers")
        .select("id, full_name, documents, document_metadata, created_at")
        .eq("store_id", storeId)
        .eq("id", customerId)
        .maybeSingle();

      if (cErr || !c) {
        return {
          success: true,
          data: { files: [], totalCount: 0, hasMore: false },
        };
      }

      const docs: string[] = Array.isArray(c.documents) ? c.documents : [];
      const fileNames: Record<string, string> =
        c.document_metadata?.fileNames || {};
      const isLocked = Boolean(c.document_metadata?.isLocked);

      allMatched = docs
        .map((docUrl, idx): FileItem => {
          const clean = docUrl.split("?")[0];
          const rawName = clean.split("/").pop() || `document_${idx + 1}.webp`;
          const customLabel = fileNames[docUrl] || null;
          return {
            id: `custdoc:${c.id}:${idx}:${rawName}`,
            name: rawName,
            displayName: customLabel,
            folder: `${CUSTOMER_FOLDER_PREFIX}${c.id}`,
            folderLabel: c.full_name,
            source: "customer",
            customerId: c.id,
            isLocked,
            bucket: CUSTOMER_BUCKET,
            storagePath: extractCustomerStoragePath(docUrl) || "",
            directUrl: docUrl,
            size: 0,
            mimetype: "image/webp",
            url: docUrl,
            createdAt: c.created_at || new Date().toISOString(),
            updatedAt: c.created_at || new Date().toISOString(),
          };
        })
        .filter((f) => {
          if (!q) return true;
          const label = (f.displayName || f.name).toLowerCase();
          return label.includes(q) || f.name.toLowerCase().includes(q);
        });
    } else {
      const folder = params.folderName || "public";
      const { data: items, error: listErr } = await admin.storage
        .from(STORE_BUCKET)
        .list(`${storeId}/${folder}`, {
          limit: 1000,
          sortBy: { column: "created_at", order: "desc" },
        });

      if (listErr) throw listErr;

      allMatched = (items || [])
        .filter((item) => item.name && item.name !== ".keep")
        .filter((item) => (!q ? true : item.name.toLowerCase().includes(q)))
        .map((item): FileItem => {
          const storagePath = `${storeId}/${folder}/${item.name}`;
          const {
            data: { publicUrl },
          } = admin.storage.from(STORE_BUCKET).getPublicUrl(storagePath);

          return {
            id: item.id || `${folder}_${item.name}`,
            name: item.name,
            folder,
            folderLabel: formatFolderDisplayName(folder),
            source: "storage",
            bucket: STORE_BUCKET,
            storagePath,
            size: Number(item.metadata?.size || 0),
            mimetype: item.metadata?.mimetype || "image/webp",
            url: publicUrl,
            createdAt: item.created_at || new Date().toISOString(),
            updatedAt: item.updated_at || new Date().toISOString(),
          };
        });
    }

    const totalCount = allMatched.length;
    const paged = allMatched.slice(offset, offset + limit);

    return {
      success: true,
      data: {
        files: paged,
        totalCount,
        hasMore: offset + paged.length < totalCount,
      },
    };
  } catch (err: any) {
    console.error("Admin paginated file fallback error:", err);
    return { success: false, error: err.message || "Failed to list files" };
  }
}

export async function createFolder(
  folderName: string,
  targetStoreId: string
): Promise<{
  success: boolean;
  folder?: FolderItem;
  error?: string;
}> {
  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const cleanName = folderName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (!cleanName) {
    return { success: false, error: "Invalid folder name" };
  }

  if (cleanName === "public" || cleanName.startsWith("customer")) {
    return {
      success: false,
      error:
        cleanName === "public"
          ? "The folder 'public' already exists by default"
          : "Folder names starting with 'customer' are reserved for Customer Profiles",
    };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  try {
    const { error: uploadError } = await admin.storage
      .from(STORE_BUCKET)
      .upload(`${storeId}/${cleanName}/.keep`, Buffer.from(""), {
        upsert: true,
      });

    if (uploadError) throw uploadError;

    const newFolder: FolderItem = {
      id: cleanName,
      name: cleanName,
      displayName: formatFolderDisplayName(cleanName),
      fileCount: 0,
      isPublic: false,
      kind: "custom",
      createdAt: new Date().toISOString(),
    };

    return { success: true, folder: newFolder };
  } catch (err: any) {
    console.error("Failed to create folder:", err);
    return { success: false, error: err.message || "Failed to create folder" };
  }
}

export async function renameFolder(
  oldName: string,
  newName: string,
  targetStoreId: string
): Promise<{ success: boolean; newFolderName?: string; error?: string }> {
  if (oldName === "public" || isCustomerFolder(oldName)) {
    return {
      success: false,
      error: "Cannot rename default or Customer Profile folders here",
    };
  }

  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const cleanNewName = newName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (
    !cleanNewName ||
    cleanNewName === oldName ||
    cleanNewName.startsWith("customer")
  ) {
    return { success: false, error: "Invalid or reserved folder name" };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  try {
    const { data: files, error: listErr } = await admin.storage
      .from(STORE_BUCKET)
      .list(`${storeId}/${oldName}`, { limit: 1000 });

    if (listErr) throw listErr;

    await admin.storage
      .from(STORE_BUCKET)
      .upload(`${storeId}/${cleanNewName}/.keep`, Buffer.from(""), {
        upsert: true,
      });

    const realFiles = (files || []).filter(
      (f) => f.name && f.name !== ".keep"
    );

    await runInBatches(realFiles, CONCURRENCY_LIMIT, async (file) => {
      const fromPath = `${storeId}/${oldName}/${file.name}`;
      const toPath = `${storeId}/${cleanNewName}/${file.name}`;
      await admin.storage.from(STORE_BUCKET).move(fromPath, toPath);
    });

    await admin.storage
      .from(STORE_BUCKET)
      .remove([`${storeId}/${oldName}/.keep`]);

    return { success: true, newFolderName: cleanNewName };
  } catch (err: any) {
    console.error("Failed to rename folder:", err);
    return { success: false, error: err.message || "Failed to rename folder" };
  }
}

export async function deleteFolder(
  folderName: string,
  moveFilesToPublic: boolean = true,
  targetStoreId: string
): Promise<{ success: boolean; error?: string }> {
  if (folderName === "public" || isCustomerFolder(folderName)) {
    return {
      success: false,
      error: "Cannot delete default or Customer Profile folders",
    };
  }

  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  try {
    const { data: files, error: listErr } = await admin.storage
      .from(STORE_BUCKET)
      .list(`${storeId}/${folderName}`, { limit: 1000 });

    if (listErr) throw listErr;

    const realFiles = (files || []).filter(
      (f) => f.name && f.name !== ".keep"
    );

    if (realFiles.length > 0) {
      if (moveFilesToPublic) {
        await runInBatches(realFiles, CONCURRENCY_LIMIT, async (file) => {
          const fromPath = `${storeId}/${folderName}/${file.name}`;
          const toPath = `${storeId}/public/${file.name}`;
          await admin.storage.from(STORE_BUCKET).move(fromPath, toPath);
        });
      } else {
        const paths = realFiles.map(
          (f) => `${storeId}/${folderName}/${f.name}`
        );
        await admin.storage.from(STORE_BUCKET).remove(paths);
      }
    }

    await admin.storage
      .from(STORE_BUCKET)
      .remove([`${storeId}/${folderName}/.keep`]);

    return { success: true };
  } catch (err: any) {
    console.error("Failed to delete folder:", err);
    return { success: false, error: err.message || "Failed to delete folder" };
  }
}

export async function uploadFiles(
  folderName: string = "public",
  formData: FormData,
  targetStoreId: string
): Promise<{
  success: boolean;
  uploadedFiles: FileItem[];
  error?: string;
}> {
  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, uploadedFiles: [], error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();
  const rawFiles = formData.getAll("files");

  if (!rawFiles || rawFiles.length === 0) {
    return { success: false, uploadedFiles: [], error: "No files provided" };
  }

  const customerId = getCustomerIdFromFolder(folderName);

  try {
    if (customerId) {
      const { data: customer, error: custErr } = await admin
        .from("customers")
        .select("id, full_name, documents, document_metadata")
        .eq("id", customerId)
        .eq("store_id", storeId)
        .single();

      if (custErr || !customer) {
        return {
          success: false,
          uploadedFiles: [],
          error: "Customer profile not found in this store.",
        };
      }

      if (customer.document_metadata?.isLocked) {
        return {
          success: false,
          uploadedFiles: [],
          error: "This customer profile is locked and cannot be modified.",
        };
      }

      const validFiles = rawFiles.filter(
        (item): item is File => item instanceof File
      );

      const uploadedResults = await runInBatches(
        validFiles,
        CONCURRENCY_LIMIT,
        async (
          file
        ): Promise<{
          item: FileItem;
          publicUrl: string;
          friendlyName: string;
        } | null> => {
          const cleanFileName = file.name
            .replace(/[^a-zA-Z0-9.-]/g, "_")
            .toLowerCase();
          const baseName = cleanFileName.replace(/\.[^/.]+$/, "");
          const uniqueName = `${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 6)}_${baseName}.webp`;
          const storagePath = `customers/${storeId}/${customerId}/${uniqueName}`;

          let buffer: Buffer = Buffer.from(await file.arrayBuffer());
          let contentType = file.type || "image/webp";

          if (file.type !== "image/webp" && file.type.startsWith("image/")) {
            try {
              buffer = await sharp(buffer)
                .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
                .webp({ quality: 75, effort: 4 })
                .toBuffer();
              contentType = "image/webp";
            } catch {
              // Keep original buffer
            }
          }

          const { data: uploadData, error: uploadError } = await admin.storage
            .from(CUSTOMER_BUCKET)
            .upload(storagePath, buffer, {
              contentType,
              cacheControl: "3600",
              upsert: true,
            });

          if (uploadError || !uploadData) return null;

          const {
            data: { publicUrl },
          } = admin.storage.from(CUSTOMER_BUCKET).getPublicUrl(uploadData.path);

          const now = new Date().toISOString();
          return {
            publicUrl,
            friendlyName: file.name,
            item: {
              id: `custdoc:${customerId}:${Date.now()}:${uniqueName}`,
              name: uniqueName,
              displayName: file.name,
              folder: folderName,
              folderLabel: customer.full_name,
              source: "customer",
              customerId,
              isLocked: false,
              bucket: CUSTOMER_BUCKET,
              storagePath: uploadData.path,
              directUrl: publicUrl,
              size: buffer.length,
              mimetype: contentType,
              url: publicUrl,
              createdAt: now,
              updatedAt: now,
            },
          };
        }
      );

      const succeeded = uploadedResults.filter(
        (r): r is NonNullable<typeof r> => r !== null
      );

      if (succeeded.length > 0) {
        const currentDocs: string[] = Array.isArray(customer.documents)
          ? customer.documents
          : [];
        const newUrls = succeeded.map((s) => s.publicUrl);
        const currentMeta =
          customer.document_metadata &&
          typeof customer.document_metadata === "object"
            ? customer.document_metadata
            : {};
        const updatedFileNames: Record<string, string> = {
          ...(currentMeta.fileNames || {}),
        };
        for (const s of succeeded) {
          updatedFileNames[s.publicUrl] = s.friendlyName;
        }

        const { error: updateErr } = await admin
          .from("customers")
          .update({
            documents: [...newUrls, ...currentDocs],
            document_metadata: {
              ...currentMeta,
              fileNames: updatedFileNames,
            },
          })
          .eq("id", customerId)
          .eq("store_id", storeId);

        if (updateErr) throw updateErr;
      }

      return {
        success: true,
        uploadedFiles: succeeded.map((s) => s.item),
      };
    }

    const validFiles = rawFiles.filter(
      (item): item is File => item instanceof File
    );
    const uploadedResults = await runInBatches(
      validFiles,
      CONCURRENCY_LIMIT,
      async (file): Promise<FileItem | null> => {
        const cleanFileName = file.name
          .replace(/[^a-zA-Z0-9.-]/g, "_")
          .toLowerCase();
        const uniqueName = `${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 6)}_${cleanFileName}`;
        const filePath = `${storeId}/${folderName}/${uniqueName}`;

        let buffer: Buffer = Buffer.from(await file.arrayBuffer());
        let contentType = file.type || "image/webp";

        if (file.type !== "image/webp" && file.type.startsWith("image/")) {
          try {
            buffer = await sharp(buffer)
              .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
              .webp({ quality: 75, effort: 4 })
              .toBuffer();
            contentType = "image/webp";
          } catch {
            // Keep original buffer
          }
        }

        const { data: uploadData, error: uploadError } = await admin.storage
          .from(STORE_BUCKET)
          .upload(filePath, buffer, {
            contentType,
            cacheControl: "3600",
            upsert: true,
          });

        if (uploadError || !uploadData) return null;

        const {
          data: { publicUrl },
        } = admin.storage.from(STORE_BUCKET).getPublicUrl(uploadData.path);

        const now = new Date().toISOString();
        return {
          id: uploadData.id || `${folderName}_${uniqueName}`,
          name: uniqueName,
          folder: folderName,
          folderLabel: formatFolderDisplayName(folderName),
          source: "storage",
          bucket: STORE_BUCKET,
          storagePath: uploadData.path,
          size: buffer.length,
          mimetype: contentType,
          url: publicUrl,
          createdAt: now,
          updatedAt: now,
        };
      }
    );

    return {
      success: true,
      uploadedFiles: uploadedResults.filter((f): f is FileItem => f !== null),
    };
  } catch (err: any) {
    console.error("Admin upload error:", err);
    return {
      success: false,
      uploadedFiles: [],
      error: err.message || "Failed to upload files",
    };
  }
}

export async function moveFilesAdvanced(
  files: FileActionRef[],
  toFolder: string,
  targetStoreId: string
): Promise<{ success: boolean; movedCount: number; error?: string }> {
  const actionable = files.filter((f) => f.folder !== toFolder);
  if (actionable.length === 0) {
    return { success: true, movedCount: 0 };
  }

  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, movedCount: 0, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();
  const targetCustomerId = getCustomerIdFromFolder(toFolder);

  try {
    const involvedCustomerIds = new Set<string>();
    if (targetCustomerId) involvedCustomerIds.add(targetCustomerId);
    for (const f of actionable) {
      const cid = f.customerId || getCustomerIdFromFolder(f.folder);
      if (cid) involvedCustomerIds.add(cid);
    }

    const customerMap = new Map<string, any>();
    if (involvedCustomerIds.size > 0) {
      const { data: custRows, error: custErr } = await admin
        .from("customers")
        .select("id, full_name, documents, document_metadata")
        .eq("store_id", storeId)
        .in("id", Array.from(involvedCustomerIds));

      if (custErr) throw custErr;
      for (const c of custRows || []) {
        if (c.document_metadata?.isLocked) {
          return {
            success: false,
            movedCount: 0,
            error: `Customer profile "${c.full_name}" is locked and cannot be modified.`,
          };
        }
        customerMap.set(c.id, c);
      }

      if (targetCustomerId && !customerMap.has(targetCustomerId)) {
        return {
          success: false,
          movedCount: 0,
          error: "Target customer profile not found in this store.",
        };
      }
    }

    const customerUrlsToRemove = new Map<string, Set<string>>();
    const customerUrlsToAdd = new Map<
      string,
      { url: string; label: string }[]
    >();
    const customerStoragePathsToRemove: string[] = [];
    const storeStoragePathsToRemove: string[] = [];

    let movedCount = 0;

    await runInBatches(actionable, CONCURRENCY_LIMIT, async (file) => {
      const sourceCustomerId =
        file.customerId || getCustomerIdFromFolder(file.folder);

      if (!sourceCustomerId && !targetCustomerId) {
        const fromPath =
          file.storagePath || `${storeId}/${file.folder}/${file.name}`;
        const toPath = `${storeId}/${toFolder}/${file.name}`;
        const { error: moveErr } = await admin.storage
          .from(STORE_BUCKET)
          .move(fromPath, toPath);
        if (!moveErr) movedCount++;
        return;
      }

      if (!sourceCustomerId && targetCustomerId) {
        const fromPath =
          file.storagePath || `${storeId}/${file.folder}/${file.name}`;
        const { data: blob, error: dlErr } = await admin.storage
          .from(STORE_BUCKET)
          .download(fromPath);
        if (dlErr || !blob) return;

        const buffer = Buffer.from(await blob.arrayBuffer());
        const destName = `${Date.now()}_${stripTimestampPrefix(file.name)}`;
        const destPath = `customers/${storeId}/${targetCustomerId}/${destName}`;

        const { data: upData, error: upErr } = await admin.storage
          .from(CUSTOMER_BUCKET)
          .upload(destPath, buffer, {
            contentType: blob.type || "image/webp",
            cacheControl: "3600",
            upsert: true,
          });
        if (upErr || !upData) return;

        const {
          data: { publicUrl },
        } = admin.storage.from(CUSTOMER_BUCKET).getPublicUrl(upData.path);

        const list = customerUrlsToAdd.get(targetCustomerId) || [];
        list.push({
          url: publicUrl,
          label: file.displayName || stripTimestampPrefix(file.name),
        });
        customerUrlsToAdd.set(targetCustomerId, list);
        storeStoragePathsToRemove.push(fromPath);
        movedCount++;
        return;
      }

      if (sourceCustomerId) {
        const docUrl = file.directUrl || file.url || "";
        const sourcePath =
          file.storagePath ||
          (docUrl ? extractCustomerStoragePath(docUrl) : null);

        let buffer: Buffer | null = null;
        let contentType = "image/webp";

        if (sourcePath) {
          const { data: blob } = await admin.storage
            .from(CUSTOMER_BUCKET)
            .download(sourcePath);
          if (blob) {
            buffer = Buffer.from(await blob.arrayBuffer());
            contentType = blob.type || "image/webp";
          }
        }

        if (!buffer && docUrl) {
          const res = await fetch(docUrl);
          if (res.ok) {
            buffer = Buffer.from(await res.arrayBuffer());
            contentType = res.headers.get("content-type") || "image/webp";
          }
        }

        if (!buffer) return;

        const cleanBase = stripTimestampPrefix(file.name);
        const destFileName = `${Date.now()}_${cleanBase}`;

        if (targetCustomerId) {
          const destPath = `customers/${storeId}/${targetCustomerId}/${destFileName}`;
          const { data: upData, error: upErr } = await admin.storage
            .from(CUSTOMER_BUCKET)
            .upload(destPath, buffer, {
              contentType,
              cacheControl: "3600",
              upsert: true,
            });
          if (upErr || !upData) return;

          const {
            data: { publicUrl },
          } = admin.storage.from(CUSTOMER_BUCKET).getPublicUrl(upData.path);

          const addList = customerUrlsToAdd.get(targetCustomerId) || [];
          addList.push({
            url: publicUrl,
            label: file.displayName || cleanBase,
          });
          customerUrlsToAdd.set(targetCustomerId, addList);
        } else {
          const destPath = `${storeId}/${toFolder}/${destFileName}`;
          const { error: upErr } = await admin.storage
            .from(STORE_BUCKET)
            .upload(destPath, buffer, {
              contentType,
              cacheControl: "3600",
              upsert: true,
            });
          if (upErr) return;
        }

        if (docUrl) {
          const remSet =
            customerUrlsToRemove.get(sourceCustomerId) || new Set();
          remSet.add(docUrl);
          remSet.add(docUrl.split("?")[0]);
          customerUrlsToRemove.set(sourceCustomerId, remSet);
        }
        if (sourcePath) {
          customerStoragePathsToRemove.push(sourcePath);
        }
        movedCount++;
      }
    });

    if (storeStoragePathsToRemove.length > 0) {
      await admin.storage.from(STORE_BUCKET).remove(storeStoragePathsToRemove);
    }
    if (customerStoragePathsToRemove.length > 0) {
      await admin.storage
        .from(CUSTOMER_BUCKET)
        .remove(customerStoragePathsToRemove);
    }

    const affectedCustIds = new Set([
      ...customerUrlsToRemove.keys(),
      ...customerUrlsToAdd.keys(),
    ]);

    for (const cid of affectedCustIds) {
      const cust = customerMap.get(cid);
      if (!cust) continue;

      const remSet = customerUrlsToRemove.get(cid) || new Set();
      const additions = customerUrlsToAdd.get(cid) || [];

      let docs: string[] = Array.isArray(cust.documents)
        ? [...cust.documents]
        : [];
      if (remSet.size > 0) {
        docs = docs.filter(
          (u) => !remSet.has(u) && !remSet.has(u.split("?")[0])
        );
      }
      if (additions.length > 0) {
        docs = [...additions.map((a) => a.url), ...docs];
      }

      const meta =
        cust.document_metadata && typeof cust.document_metadata === "object"
          ? { ...cust.document_metadata }
          : {};
      const updatedFileNames: Record<string, string> = {
        ...(meta.fileNames || {}),
      };
      for (const remUrl of remSet) {
        delete updatedFileNames[remUrl];
      }
      for (const add of additions) {
        updatedFileNames[add.url] = add.label;
      }

      const updatedMetaFolders = Array.isArray(meta.folders)
        ? meta.folders.map((mf: any) => ({
            ...mf,
            filePaths: Array.isArray(mf.filePaths)
              ? mf.filePaths.filter(
                  (p: string) =>
                    !remSet.has(p) && !remSet.has(p.split("?")[0])
                )
              : [],
          }))
        : [];

      await admin
        .from("customers")
        .update({
          documents: docs,
          document_metadata: {
            ...meta,
            folders: updatedMetaFolders,
            fileNames: updatedFileNames,
          },
        })
        .eq("id", cid)
        .eq("store_id", storeId);
    }

    return { success: true, movedCount };
  } catch (err: any) {
    console.error("Failed to move files:", err);
    return {
      success: false,
      movedCount: 0,
      error: err.message || "Failed to move files",
    };
  }
}

export async function deleteFilesAdvanced(
  files: FileActionRef[],
  targetStoreId: string
): Promise<{ success: boolean; deletedCount: number; error?: string }> {
  if (files.length === 0) return { success: true, deletedCount: 0 };

  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, deletedCount: 0, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  try {
    const storePaths: string[] = [];
    const byCustomer = new Map<string, FileActionRef[]>();

    for (const f of files) {
      const cid = f.customerId || getCustomerIdFromFolder(f.folder);
      if (cid || f.source === "customer") {
        if (!cid) continue;
        const arr = byCustomer.get(cid) || [];
        arr.push(f);
        byCustomer.set(cid, arr);
      } else {
        storePaths.push(f.storagePath || `${storeId}/${f.folder}/${f.name}`);
      }
    }

    if (byCustomer.size > 0) {
      const { data: custRows, error: custErr } = await admin
        .from("customers")
        .select("id, full_name, documents, document_metadata")
        .eq("store_id", storeId)
        .in("id", Array.from(byCustomer.keys()));

      if (custErr) throw custErr;

      for (const c of custRows || []) {
        if (c.document_metadata?.isLocked) {
          return {
            success: false,
            deletedCount: 0,
            error: `Customer profile "${c.full_name}" is locked and its documents cannot be deleted.`,
          };
        }
      }

      const customerStoragePaths: string[] = [];

      for (const c of custRows || []) {
        const toDeleteRefs = byCustomer.get(c.id) || [];
        const urlsToRemove = new Set<string>();

        for (const ref of toDeleteRefs) {
          const docUrl = ref.directUrl || ref.url;
          if (docUrl) {
            urlsToRemove.add(docUrl);
            urlsToRemove.add(docUrl.split("?")[0]);
          }
          const sp =
            ref.storagePath ||
            (docUrl ? extractCustomerStoragePath(docUrl) : null);
          if (sp) customerStoragePaths.push(sp);
        }

        const updatedDocs = (
          Array.isArray(c.documents) ? c.documents : []
        ).filter(
          (doc: string) =>
            !urlsToRemove.has(doc) && !urlsToRemove.has(doc.split("?")[0])
        );

        const meta =
          c.document_metadata && typeof c.document_metadata === "object"
            ? { ...c.document_metadata }
            : {};
        const updatedFileNames: Record<string, string> = {
          ...(meta.fileNames || {}),
        };
        for (const u of urlsToRemove) {
          delete updatedFileNames[u];
        }
        const updatedFolders = Array.isArray(meta.folders)
          ? meta.folders.map((mf: any) => ({
              ...mf,
              filePaths: Array.isArray(mf.filePaths)
                ? mf.filePaths.filter(
                    (p: string) =>
                      !urlsToRemove.has(p) && !urlsToRemove.has(p.split("?")[0])
                  )
                : [],
            }))
          : [];

        const { error: upErr } = await admin
          .from("customers")
          .update({
            documents: updatedDocs,
            document_metadata: {
              ...meta,
              folders: updatedFolders,
              fileNames: updatedFileNames,
            },
          })
          .eq("id", c.id)
          .eq("store_id", storeId);

        if (upErr) throw upErr;
      }

      if (customerStoragePaths.length > 0) {
        await admin.storage
          .from(CUSTOMER_BUCKET)
          .remove(customerStoragePaths);
      }
    }

    if (storePaths.length > 0) {
      const { error: delErr } = await admin.storage
        .from(STORE_BUCKET)
        .remove(storePaths);
      if (delErr) throw delErr;
    }

    return { success: true, deletedCount: files.length };
  } catch (err: any) {
    console.error("Failed to delete files:", err);
    return {
      success: false,
      deletedCount: 0,
      error: err.message || "Failed to delete files",
    };
  }
}

export async function rotateAndSaveImage(
  ref: FileActionRef,
  degrees: number,
  targetStoreId: string
): Promise<{
  success: boolean;
  newSize?: number;
  timestamp?: number;
  error?: string;
}> {
  const ctx = await verifyAdminStoreAccess(targetStoreId);
  if (!ctx.success || !ctx.storeId) {
    return { success: false, error: ctx.error };
  }

  const { storeId } = ctx;
  const admin = getAdminStorageClient();

  const customerId = ref.customerId || getCustomerIdFromFolder(ref.folder);
  const isCustomer = Boolean(customerId || ref.source === "customer");
  const bucket = isCustomer ? CUSTOMER_BUCKET : STORE_BUCKET;

  try {
    if (customerId) {
      const { data: cust } = await admin
        .from("customers")
        .select("document_metadata")
        .eq("id", customerId)
        .eq("store_id", storeId)
        .maybeSingle();

      if (cust?.document_metadata?.isLocked) {
        return {
          success: false,
          error:
            "This customer profile is locked and its images cannot be modified.",
        };
      }
    }

    const docUrl = ref.directUrl || ref.url || "";
    const filePath = isCustomer
      ? ref.storagePath || extractCustomerStoragePath(docUrl) || ""
      : ref.storagePath || `${storeId}/${ref.folder}/${ref.name}`;

    if (!filePath) {
      return {
        success: false,
        error: "Could not resolve storage path for rotation",
      };
    }

    const { data: fileData, error: downloadError } = await admin.storage
      .from(bucket)
      .download(filePath);

    if (downloadError || !fileData) {
      throw (
        downloadError || new Error("Failed to download image for rotation")
      );
    }

    const inputBuffer = Buffer.from(await fileData.arrayBuffer());
    const normalizedDegrees = ((degrees % 360) + 360) % 360;

    const rotatedBuffer = await sharp(inputBuffer)
      .rotate(normalizedDegrees)
      .webp({ quality: 75, effort: 4 })
      .toBuffer();

    const { error: uploadError } = await admin.storage
      .from(bucket)
      .upload(filePath, rotatedBuffer, {
        contentType: "image/webp",
        cacheControl: "3600",
        upsert: true,
      });

    if (uploadError) throw uploadError;

    return {
      success: true,
      newSize: rotatedBuffer.length,
      timestamp: Date.now(),
    };
  } catch (err: any) {
    console.error(`Failed to rotate image ${ref.name}:`, err);
    return { success: false, error: err.message || "Failed to rotate image" };
  }
}
