"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  FolderItem,
  FileItem,
  StorageStats,
  FileActionRef,
  FileManagerOverview,
  PaginatedFilesResult,
} from "../types";
import {
  FILE_PAGE_SIZE,
  fetchFileManagerOverview,
  fetchFilesPage,
} from "../lib/fileManagerClient";
import {
  createFolder,
  renameFolder,
  deleteFolder,
  moveFilesAdvanced,
  deleteFilesAdvanced,
  rotateAndSaveImage,
} from "@/app/actions/fileManager";

function toActionRef(file: FileItem): FileActionRef {
  return {
    id: file.id,
    name: file.name,
    folder: file.folder,
    source: file.source,
    customerId: file.customerId,
    url: file.url,
    directUrl: file.directUrl,
    storagePath: file.storagePath,
    displayName: file.displayName,
  };
}

export function useFileManagerData(storeId: string | null) {
  const queryClient = useQueryClient();

  const [activeFolderName, setActiveFolderName] = useState<string>("public");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [searchAllFolders, setSearchAllFolders] = useState<boolean>(false);

  // Reset folder & search when admin switches stores
  useEffect(() => {
    setActiveFolderName("public");
    setSearchQuery("");
    setDebouncedSearch("");
  }, [storeId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // 1. Overview (Store Folders + Customer Profile Folders + Stats)
  const {
    data: overview,
    isLoading: isLoadingOverview,
    isFetching: isFetchingFolders,
    refetch: refetchOverview,
    error: foldersError,
  } = useQuery<FileManagerOverview>({
    queryKey: ["admin-file-manager-overview", storeId],
    queryFn: () => fetchFileManagerOverview(storeId!),
    enabled: Boolean(storeId),
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  });

  const folders: FolderItem[] = overview?.folders || [];
  const stats: StorageStats | null = overview?.stats || null;

  useEffect(() => {
    if (
      overview &&
      folders.length > 0 &&
      activeFolderName !== "public" &&
      !folders.some((f) => f.name === activeFolderName)
    ) {
      setActiveFolderName("public");
    }
  }, [overview, folders, activeFolderName]);

  const isGlobalSearchActive = Boolean(searchAllFolders && debouncedSearch);
  const effectiveFolderKey = isGlobalSearchActive ? "__all__" : activeFolderName;

  // 2. Paginated Files (60 per page, infinite scroll)
  const {
    data: filesPages,
    isLoading: isLoadingFilesQuery,
    isFetching: isFetchingFiles,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch: refetchFiles,
    error: filesError,
  } = useInfiniteQuery<PaginatedFilesResult>({
    queryKey: [
      "admin-file-manager-files",
      storeId,
      effectiveFolderKey,
      debouncedSearch,
    ],
    queryFn: ({ pageParam = 0 }) =>
      fetchFilesPage({
        storeId: storeId!,
        folderName: activeFolderName,
        search: debouncedSearch,
        searchAllFolders: isGlobalSearchActive,
        limit: FILE_PAGE_SIZE,
        offset: Number(pageParam),
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.hasMore) return undefined;
      return allPages.reduce((sum, p) => sum + p.files.length, 0);
    },
    enabled: Boolean(storeId),
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  });

  const files = useMemo(
    () => filesPages?.pages.flatMap((p) => p.files) || [],
    [filesPages]
  );

  const totalFilesCount = filesPages?.pages[0]?.totalCount ?? files.length;

  const refreshAll = useCallback(async () => {
    if (!storeId) return;
    await Promise.all([refetchOverview(), refetchFiles()]);
  }, [storeId, refetchOverview, refetchFiles]);

  const invalidateAfterMutation = useCallback(async () => {
    if (!storeId) return;
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["admin-file-manager-overview", storeId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["admin-file-manager-files", storeId],
      }),
    ]);
  }, [queryClient, storeId]);

  const moveFileOptimistic = useCallback(
    async (file: FileItem, targetFolder: string) => {
      if (!storeId || file.folder === targetFolder) return { success: true };

      const res = await moveFilesAdvanced(
        [toActionRef(file)],
        targetFolder,
        storeId
      );
      if (!res.success) throw new Error(res.error || "Failed to move file");

      await invalidateAfterMutation();
      return { success: true };
    },
    [storeId, invalidateAfterMutation]
  );

  const moveMultipleOptimistic = useCallback(
    async (selectedFiles: FileItem[], targetFolder: string) => {
      if (!storeId) return { success: false, count: 0 };
      const actionable = selectedFiles.filter((f) => f.folder !== targetFolder);
      if (actionable.length === 0) return { success: true, count: 0 };

      const res = await moveFilesAdvanced(
        actionable.map(toActionRef),
        targetFolder,
        storeId
      );
      if (!res.success) throw new Error(res.error || "Failed to move files");

      await invalidateAfterMutation();
      return { success: true, count: res.movedCount };
    },
    [storeId, invalidateAfterMutation]
  );

  const deleteFileOptimistic = useCallback(
    async (file: FileItem) => {
      if (!storeId) return { success: false };
      const res = await deleteFilesAdvanced([toActionRef(file)], storeId);
      if (!res.success) throw new Error(res.error || "Failed to delete file");

      await invalidateAfterMutation();
      return { success: true };
    },
    [storeId, invalidateAfterMutation]
  );

  const deleteMultipleOptimistic = useCallback(
    async (selectedFiles: FileItem[]) => {
      if (!storeId || selectedFiles.length === 0) {
        return { success: true, count: 0 };
      }
      const res = await deleteFilesAdvanced(
        selectedFiles.map(toActionRef),
        storeId
      );
      if (!res.success) throw new Error(res.error || "Failed to delete files");

      await invalidateAfterMutation();
      return { success: true, count: res.deletedCount };
    },
    [storeId, invalidateAfterMutation]
  );

  const createFolderOptimistic = useCallback(
    async (folderName: string) => {
      if (!storeId) throw new Error("No store selected");
      const res = await createFolder(folderName, storeId);
      if (!res.success || !res.folder) {
        throw new Error(res.error || "Failed to create folder");
      }
      await queryClient.invalidateQueries({
        queryKey: ["admin-file-manager-overview", storeId],
      });
      return res.folder;
    },
    [queryClient, storeId]
  );

  const renameFolderOptimistic = useCallback(
    async (oldName: string, newName: string) => {
      if (!storeId) throw new Error("No store selected");
      const res = await renameFolder(oldName, newName, storeId);
      if (!res.success) throw new Error(res.error || "Failed to rename folder");

      await invalidateAfterMutation();
      if (activeFolderName === oldName && res.newFolderName) {
        setActiveFolderName(res.newFolderName);
      }
      return { success: true };
    },
    [storeId, activeFolderName, invalidateAfterMutation]
  );

  const deleteFolderOptimistic = useCallback(
    async (folderName: string) => {
      if (!storeId) throw new Error("No store selected");
      const res = await deleteFolder(folderName, true, storeId);
      if (!res.success) throw new Error(res.error || "Failed to delete folder");

      await invalidateAfterMutation();
      if (activeFolderName === folderName) {
        setActiveFolderName("public");
      }
      return { success: true };
    },
    [storeId, activeFolderName, invalidateAfterMutation]
  );

  const handleUploadCompleted = useCallback(async () => {
    await invalidateAfterMutation();
  }, [invalidateAfterMutation]);

  const rotateImageOptimistic = useCallback(
    async (file: FileItem, degrees: number) => {
      if (!storeId) throw new Error("No store selected");
      const res = await rotateAndSaveImage(toActionRef(file), degrees, storeId);
      if (!res.success) {
        throw new Error(res.error || "Failed to save rotated image");
      }

      const ts = res.timestamp || Date.now();
      const baseUrl = file.url.split("?")[0];
      const updatedUrl = `${baseUrl}?v=${ts}`;

      await invalidateAfterMutation();
      return { success: true, updatedUrl };
    },
    [storeId, invalidateAfterMutation]
  );

  return {
    folders,
    isLoadingFolders: isLoadingOverview,
    isFetchingFolders,
    foldersError,

    files,
    totalFilesCount,
    hasNextPage: Boolean(hasNextPage),
    isFetchingNextPage,
    fetchNextPage,
    isLoadingFiles: isLoadingFilesQuery,
    isFetchingFiles,
    filesError,

    stats,

    activeFolderName,
    setActiveFolderName,

    searchQuery,
    setSearchQuery,
    searchAllFolders,
    setSearchAllFolders,
    isGlobalSearchActive,

    refreshAll,
    moveFileOptimistic,
    moveMultipleOptimistic,
    deleteFileOptimistic,
    deleteMultipleOptimistic,
    createFolderOptimistic,
    renameFolderOptimistic,
    deleteFolderOptimistic,
    handleUploadCompleted,
    rotateImageOptimistic,
  };
}
