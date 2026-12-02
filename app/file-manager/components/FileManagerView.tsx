"use client";

import React, { useState, useEffect } from "react";
import { FolderItem, FileItem } from "../types";
import { useFileManagerData } from "../hooks/useFileManagerData";
import { useTransactionStores } from "@/app/transaction/hooks/useTransactionStores";
import { FolderList } from "./FolderList";
import { FileList } from "./FileList";
import { UploadModal } from "./UploadModal";
import { CreateFolderModal } from "./CreateFolderModal";
import { ImagePreviewModal } from "./ImagePreviewModal";
import { compressImageToWebP } from "../utils/compression";
import { uploadFiles } from "@/app/actions/fileManager";
import {
  FolderArchive,
  HardDrive,
  Sparkles,
  Files,
  Loader2,
  Users,
  Store as StoreIcon,
  PanelLeftOpen,
  X,
} from "lucide-react";

const STORAGE_KEY_ADMIN_STORE = "junlink-admin-file-manager-store";

interface FileManagerViewProps {
  /**
   * When rendered inside /stores/[id], locks File Manager to that store
   * and hides the multi-store selector.
   */
  lockedStoreId?: string;
}

export const FileManagerView: React.FC<FileManagerViewProps> = ({
  lockedStoreId,
}) => {
  const { data: stores = [], isLoading: isLoadingStores } =
    useTransactionStores();

  const [selectedStoreId, setSelectedStoreId] = useState<string>(
    lockedStoreId || ""
  );
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);

  // Initialize selected store when not locked
  useEffect(() => {
    if (lockedStoreId) {
      setSelectedStoreId(lockedStoreId);
      return;
    }
    if (stores.length === 0) return;

    let initial = "";
    try {
      const saved = localStorage.getItem(STORAGE_KEY_ADMIN_STORE);
      if (saved && stores.some((s) => s.store_id === saved)) {
        initial = saved;
      }
    } catch {
      // Ignore
    }

    if (!initial) {
      initial = stores[0].store_id;
    }
    setSelectedStoreId((prev) =>
      prev && stores.some((s) => s.store_id === prev) ? prev : initial
    );
  }, [lockedStoreId, stores]);

  const handleStoreChange = (newStoreId: string) => {
    setSelectedStoreId(newStoreId);
    try {
      localStorage.setItem(STORAGE_KEY_ADMIN_STORE, newStoreId);
    } catch {
      // Ignore
    }
  };

  const effectiveStoreId = lockedStoreId || selectedStoreId || null;

  const {
    folders,
    isFetchingFolders,
    files,
    totalFilesCount,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    isLoadingFiles,
    isFetchingFiles,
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
  } = useFileManagerData(effectiveStoreId);

  const [draggedFile, setDraggedFile] = useState<FileItem | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
  const [folderToRename, setFolderToRename] = useState<FolderItem | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  const activeFolderItem = folders.find((f) => f.name === activeFolderName);
  const currentStoreName =
    stores.find((s) => s.store_id === effectiveStoreId)?.store_name || "";

  const getTargetLabel = (targetFolder: string) =>
    folders.find((f) => f.name === targetFolder)?.displayName || targetFolder;

  const handleDragStart = (e: React.DragEvent, file: FileItem) => {
    setDraggedFile(file);
    e.dataTransfer.setData("text/plain", file.name);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDropOnFolder = async (targetFolder: string) => {
    if (!draggedFile) return;
    if (draggedFile.folder === targetFolder) {
      setDraggedFile(null);
      return;
    }

    const fileToMove = draggedFile;
    setDraggedFile(null);
    const label = getTargetLabel(targetFolder);

    showToast(`Moving to "${label}"...`);
    try {
      await moveFileOptimistic(fileToMove, targetFolder);
      showToast(`Moved to "${label}"!`);
    } catch (err: any) {
      showToast(`Failed to move: ${err.message}`);
    }
  };

  const handleMoveFile = async (file: FileItem, targetFolder: string) => {
    if (file.folder === targetFolder) return;
    const label = getTargetLabel(targetFolder);

    showToast(`Moving to "${label}"...`);
    try {
      await moveFileOptimistic(file, targetFolder);
      showToast(`Moved to "${label}"`);
    } catch (err: any) {
      showToast(`Failed to move: ${err.message}`);
    }
  };

  const handleMoveMultiple = async (
    selectedFiles: FileItem[],
    targetFolder: string
  ) => {
    const label = getTargetLabel(targetFolder);
    showToast(`Moving ${selectedFiles.length} images to "${label}"...`);
    try {
      const res = await moveMultipleOptimistic(selectedFiles, targetFolder);
      showToast(
        `Moved ${res.count ?? selectedFiles.length} images to "${label}"`
      );
    } catch (err: any) {
      showToast(`Failed to move files: ${err.message}`);
    }
  };

  const handleDeleteFile = async (file: FileItem) => {
    const name = file.displayName || file.name;
    if (!confirm(`Delete image "${name}" permanently?`)) return;

    try {
      await deleteFileOptimistic(file);
      showToast("File deleted");
    } catch (err: any) {
      showToast(`Failed to delete: ${err.message}`);
    }
  };

  const handleDeleteMultiple = async (selectedFiles: FileItem[]) => {
    showToast(`Deleting ${selectedFiles.length} images...`);
    try {
      const res = await deleteMultipleOptimistic(selectedFiles);
      showToast(`Deleted ${res.count ?? selectedFiles.length} images`);
    } catch (err: any) {
      showToast(`Failed to delete files: ${err.message}`);
    }
  };

  const handleRotateFile = async (file: FileItem, degrees: number) => {
    showToast(`Saving rotation (${degrees}°)...`);
    try {
      const res = await rotateImageOptimistic(file, degrees);
      if (
        previewFile &&
        (previewFile.id === file.id || previewFile.name === file.name)
      ) {
        setPreviewFile((prev) =>
          prev ? { ...prev, url: res.updatedUrl } : null
        );
      }
      showToast("Saved rotation!");
    } catch (err: any) {
      showToast(`Failed to rotate: ${err.message}`);
      throw err;
    }
  };

  const handleFolderModalSubmit = async (
    folderName: string
  ): Promise<boolean> => {
    if (folderToRename) {
      try {
        await renameFolderOptimistic(folderToRename.name, folderName);
        showToast(`Renamed folder to "${folderName}"`);
        setFolderToRename(null);
        return true;
      } catch (err: any) {
        showToast(`Failed to rename: ${err.message}`);
        return false;
      }
    } else {
      try {
        await createFolderOptimistic(folderName);
        showToast(`Folder "${folderName}" created`);
        return true;
      } catch (err: any) {
        showToast(`Failed to create folder: ${err.message}`);
        return false;
      }
    }
  };

  const handleDeleteFolderClick = async (folder: FolderItem) => {
    if (
      !confirm(
        `Are you sure you want to delete folder "${folder.displayName}"? Any files inside will be moved back to the public unsorted folder.`
      )
    ) {
      return;
    }

    try {
      await deleteFolderOptimistic(folder.name);
      showToast(`Folder "${folder.displayName}" deleted`);
    } catch (err: any) {
      alert(err.message || "Failed to delete folder");
    }
  };

  const handleDropFromDesktop = async (desktopFiles: FileList) => {
    if (!effectiveStoreId) return;
    if (activeFolderItem?.isLocked) {
      showToast("This customer profile is locked.");
      return;
    }

    const label = activeFolderItem?.displayName || activeFolderName;
    showToast(`Compressing and uploading ${desktopFiles.length} images...`);
    try {
      const compressedFiles: File[] = [];
      for (let i = 0; i < desktopFiles.length; i++) {
        const f = desktopFiles[i];
        if (f.type.startsWith("image/")) {
          const res = await compressImageToWebP(f);
          compressedFiles.push(res.file);
        } else {
          compressedFiles.push(f);
        }
      }

      const fd = new FormData();
      compressedFiles.forEach((f) => fd.append("files", f));

      const res = await uploadFiles(activeFolderName, fd, effectiveStoreId);
      if (res.success) {
        showToast(`Uploaded ${res.uploadedFiles.length} images to "${label}"!`);
        await handleUploadCompleted();
      } else {
        showToast(`Upload failed: ${res.error}`);
      }
    } catch (err: any) {
      showToast(`Upload error: ${err.message}`);
    }
  };

  if (!lockedStoreId && !isLoadingStores && stores.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card p-12 text-center">
        <StoreIcon className="w-10 h-10 text-muted-foreground mb-3" />
        <h2 className="text-lg font-bold text-foreground">No Stores Found</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          Create or accept an invitation to a store first to browse and organize
          store media and customer documents.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[580px] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
      {/* Top Banner / Store Partition Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/70 px-4 sm:px-6 py-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileFoldersOpen(true)}
            className="flex md:hidden h-9 w-9 items-center justify-center rounded-xl border border-border bg-background text-foreground hover:bg-muted transition-colors shrink-0"
            title="Open Folders"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>

          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md shrink-0">
            <FolderArchive className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-foreground truncate">
              File Manager
              {lockedStoreId && currentStoreName ? ` — ${currentStoreName}` : ""}
            </h1>
            <p className="text-xs text-muted-foreground truncate">
              Browse, search & organize store media and customer profile folders
            </p>
          </div>
        </div>

        {/* Store Selector (when top-level) + Quick Stats */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold">
          {!lockedStoreId && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5">
              <StoreIcon className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="text-muted-foreground hidden sm:inline">
                Store:
              </span>
              <select
                value={selectedStoreId}
                onChange={(e) => handleStoreChange(e.target.value)}
                disabled={isLoadingStores}
                className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer max-w-[180px] truncate"
              >
                {stores.map((store) => (
                  <option key={store.store_id} value={store.store_id}>
                    {store.store_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(isFetchingFiles || isFetchingFolders) && (
            <div className="flex items-center gap-1.5 rounded-full bg-primary/10 border border-primary/20 px-2.5 py-1 text-[11px] font-semibold text-primary">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span className="hidden sm:inline">Syncing...</span>
            </div>
          )}

          {stats && (
            <div className="hidden lg:flex items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5">
                <Files className="w-3.5 h-3.5 text-primary" />
                <span className="text-muted-foreground">Files:</span>
                <span className="text-foreground">{stats.totalFiles}</span>
              </div>
              {typeof stats.customerWithDocsCount === "number" && (
                <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5">
                  <Users className="w-3.5 h-3.5 text-amber-500" />
                  <span className="text-muted-foreground">Profiles:</span>
                  <span className="text-foreground">
                    {stats.customerWithDocsCount}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5">
                <HardDrive className="w-3.5 h-3.5 text-primary" />
                <span className="text-muted-foreground">Storage:</span>
                <span className="text-foreground">
                  {stats.formattedTotalSize}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Split Window */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Mobile Folder Drawer */}
        {mobileFoldersOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <div
              className="fixed inset-0 bg-background/80 backdrop-blur-sm"
              onClick={() => setMobileFoldersOpen(false)}
            />
            <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-card h-full shadow-2xl">
              <button
                type="button"
                onClick={() => setMobileFoldersOpen(false)}
                className="absolute right-3 top-3 z-20 flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"
              >
                <X className="w-4 h-4" />
              </button>
              <FolderList
                folders={folders}
                activeFolder={activeFolderName}
                onSelectFolder={(name) => {
                  setActiveFolderName(name);
                  setMobileFoldersOpen(false);
                  if (searchAllFolders && searchQuery) {
                    setSearchAllFolders(false);
                  }
                }}
                onCreateFolderClick={() => {
                  setMobileFoldersOpen(false);
                  setFolderToRename(null);
                  setIsCreateFolderOpen(true);
                }}
                onRenameFolderClick={(folder) => {
                  setMobileFoldersOpen(false);
                  setFolderToRename(folder);
                  setIsCreateFolderOpen(true);
                }}
                onDeleteFolderClick={handleDeleteFolderClick}
                onDropOnFileFolder={handleDropOnFolder}
                draggedFileName={draggedFile ? draggedFile.name : null}
              />
            </div>
          </div>
        )}

        {/* Desktop Folders Sidebar */}
        <div className="hidden md:block md:w-72 lg:w-80 shrink-0 h-full overflow-hidden">
          <FolderList
            folders={folders}
            activeFolder={activeFolderName}
            onSelectFolder={(name) => {
              setActiveFolderName(name);
              if (searchAllFolders && searchQuery) {
                setSearchAllFolders(false);
              }
            }}
            onCreateFolderClick={() => {
              setFolderToRename(null);
              setIsCreateFolderOpen(true);
            }}
            onRenameFolderClick={(folder) => {
              setFolderToRename(folder);
              setIsCreateFolderOpen(true);
            }}
            onDeleteFolderClick={handleDeleteFolderClick}
            onDropOnFileFolder={handleDropOnFolder}
            draggedFileName={draggedFile ? draggedFile.name : null}
          />
        </div>

        {/* Right Side: Files Panel */}
        <div className="flex-1 h-full overflow-hidden">
          <FileList
            currentFolder={activeFolderItem}
            currentFolderName={activeFolderName}
            files={files}
            totalFilesCount={totalFilesCount}
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            onLoadMore={() => fetchNextPage()}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            searchAllFolders={searchAllFolders}
            onToggleSearchAllFolders={setSearchAllFolders}
            isGlobalSearchActive={isGlobalSearchActive}
            isLoading={
              (isLoadingStores || isLoadingFiles) && files.length === 0
            }
            isFetching={isFetchingFiles}
            onRefresh={refreshAll}
            onUploadClick={() => setIsUploadOpen(true)}
            onDropFromDesktop={handleDropFromDesktop}
            onBackToPublicClick={() => setActiveFolderName("public")}
            availableFolders={folders}
            onMoveFile={handleMoveFile}
            onMoveMultiple={handleMoveMultiple}
            onDeleteFile={handleDeleteFile}
            onDeleteMultiple={handleDeleteMultiple}
            onPreviewFile={(f) => setPreviewFile(f)}
            onDragStart={handleDragStart}
            onRotateFile={handleRotateFile}
          />
        </div>
      </div>

      {/* Modals */}
      {effectiveStoreId && (
        <UploadModal
          isOpen={isUploadOpen}
          onClose={() => setIsUploadOpen(false)}
          targetFolder={activeFolderName}
          storeId={effectiveStoreId}
          availableFolders={folders}
          onUploadComplete={() => {
            handleUploadCompleted();
          }}
        />
      )}

      <CreateFolderModal
        isOpen={isCreateFolderOpen}
        onClose={() => {
          setIsCreateFolderOpen(false);
          setFolderToRename(null);
        }}
        onSubmit={handleFolderModalSubmit}
        initialName={folderToRename?.displayName || ""}
        isRenaming={!!folderToRename}
      />

      <ImagePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onDelete={handleDeleteFile}
        onMoveToFolder={handleMoveFile}
        availableFolders={folders}
        onRotate={handleRotateFile}
      />

      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-2xl border border-border bg-card px-4 py-2.5 text-xs font-semibold text-foreground shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-2 duration-200">
          <Sparkles className="w-4 h-4 text-primary" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
