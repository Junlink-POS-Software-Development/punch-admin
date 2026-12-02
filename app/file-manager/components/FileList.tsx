"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { FileItem, FolderItem } from "../types";
import { FileCard } from "./FileCard";
import { FileSelectionBar } from "./FileSelectionBar";
import { formatFileSize } from "../utils/compression";
import {
  Upload,
  Search,
  Grid,
  List as ListIcon,
  CheckSquare,
  Square,
  RefreshCw,
  RotateCw,
  Image as ImageIcon,
  ArrowLeft,
  Globe,
  Folder,
  Lock,
  User,
  Loader2,
  X,
} from "lucide-react";

interface FileListProps {
  currentFolder: FolderItem | undefined;
  currentFolderName: string;
  files: FileItem[];
  totalFilesCount: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  searchAllFolders: boolean;
  onToggleSearchAllFolders: (all: boolean) => void;
  isGlobalSearchActive: boolean;
  isLoading: boolean;
  isFetching?: boolean;
  onRefresh: () => void;
  onUploadClick: () => void;
  onDropFromDesktop: (files: FileList) => void;
  onBackToPublicClick: () => void;
  availableFolders: FolderItem[];
  onMoveFile: (file: FileItem, targetFolder: string) => void;
  onMoveMultiple: (files: FileItem[], targetFolder: string) => void;
  onDeleteFile: (file: FileItem) => void;
  onDeleteMultiple: (files: FileItem[]) => void;
  onPreviewFile: (file: FileItem) => void;
  onDragStart: (e: React.DragEvent, file: FileItem) => void;
  onRotateFile?: (file: FileItem, degrees: number) => void;
}

export const FileList: React.FC<FileListProps> = ({
  currentFolder,
  currentFolderName,
  files,
  totalFilesCount,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  searchQuery,
  onSearchQueryChange,
  searchAllFolders,
  onToggleSearchAllFolders,
  isGlobalSearchActive,
  isLoading,
  isFetching = false,
  onRefresh,
  onUploadClick,
  onDropFromDesktop,
  onBackToPublicClick,
  availableFolders,
  onMoveFile,
  onMoveMultiple,
  onDeleteFile,
  onDeleteMultiple,
  onPreviewFile,
  onDragStart,
  onRotateFile,
}) => {
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDesktopDragging, setIsDesktopDragging] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const isPublic = currentFolderName === "public";
  const isCustomer = currentFolder?.kind === "customer";
  const isFolderLocked = Boolean(currentFolder?.isLocked);

  // Clear selection when switching folders or toggling global search
  useEffect(() => {
    setSelectedIds(new Set());
  }, [currentFolderName, isGlobalSearchActive]);

  // Infinite Scroll IntersectionObserver
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          onLoadMore();
        }
      },
      { rootMargin: "300px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore, files.length]);

  const selectableFiles = useMemo(
    () => files.filter((f) => !f.isLocked),
    [files]
  );

  const allSelected =
    selectableFiles.length > 0 && selectedIds.size === selectableFiles.length;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableFiles.map((f) => f.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleDesktopDragOver = (e: React.DragEvent) => {
    if (isFolderLocked) return;
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      setIsDesktopDragging(true);
    }
  };

  const handleDesktopDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDesktopDragging(false);
  };

  const handleDesktopDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDesktopDragging(false);
    if (isFolderLocked) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onDropFromDesktop(e.dataTransfer.files);
    }
  };

  const handleBulkMove = (targetFolder: string) => {
    const selectedFiles = files.filter((f) => selectedIds.has(f.id) && !f.isLocked);
    if (selectedFiles.length === 0) return;
    onMoveMultiple(selectedFiles, targetFolder);
    clearSelection();
  };

  const handleBulkDelete = () => {
    const selectedFiles = files.filter((f) => selectedIds.has(f.id) && !f.isLocked);
    if (selectedFiles.length === 0) return;
    if (
      confirm(
        `Are you sure you want to delete ${selectedFiles.length} selected ${
          selectedFiles.length === 1 ? "image" : "images"
        }?`
      )
    ) {
      onDeleteMultiple(selectedFiles);
      clearSelection();
    }
  };

  const getFriendlyName = (file: FileItem) => {
    if (file.displayName && file.displayName.trim()) return file.displayName;
    const parts = file.name.split("_");
    if (parts.length > 1 && !isNaN(Number(parts[0]))) {
      return parts.slice(1).join("_");
    }
    return file.name;
  };

  return (
    <div
      onDragOver={handleDesktopDragOver}
      onDragLeave={handleDesktopDragLeave}
      onDrop={handleDesktopDrop}
      className="relative flex h-full flex-col overflow-hidden bg-background p-5"
    >
      {/* Overlay when dragging files from computer */}
      {isDesktopDragging && !isFolderLocked && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-primary/90 backdrop-blur-md text-white border-4 border-dashed border-white rounded-2xl p-6 m-3 pointer-events-none animate-in fade-in duration-150">
          <Upload className="w-12 h-12 mb-3 animate-bounce" />
          <h3 className="text-xl font-bold">Drop images to upload directly!</h3>
          <p className="text-sm opacity-90">
            Files will be compressed to WebP and added to{" "}
            {currentFolder?.displayName || currentFolderName}
          </p>
        </div>
      )}

      {/* Action Header */}
      <div className="flex flex-col gap-3 pb-4 border-b border-border lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          {!isPublic && !isGlobalSearchActive && (
            <button
              type="button"
              onClick={onBackToPublicClick}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0"
              title="Back to Public (Unsorted)"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-foreground truncate">
                {isGlobalSearchActive
                  ? `Search Results`
                  : currentFolder?.displayName || currentFolderName}
              </h2>

              {!isGlobalSearchActive && isPublic && (
                <span className="rounded-full bg-primary/10 border border-primary/20 px-2 py-0.5 text-[11px] font-semibold text-primary">
                  Unsorted Pool
                </span>
              )}

              {!isGlobalSearchActive && isCustomer && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  <User className="w-3 h-3" />
                  <span>Customer Profile</span>
                </span>
              )}

              {!isGlobalSearchActive && isFolderLocked && (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 border border-destructive/20 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                  <Lock className="w-3 h-3" />
                  <span>Locked</span>
                </span>
              )}

              {isFetching && !isLoading && (
                <span className="flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[10px] text-muted-foreground animate-pulse font-medium">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-primary" />
                  <span className="hidden sm:inline">Syncing...</span>
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {isGlobalSearchActive
                ? `${totalFilesCount} matching ${
                    totalFilesCount === 1 ? "image" : "images"
                  } across all folders`
                : `${totalFilesCount} ${
                    totalFilesCount === 1 ? "image" : "images"
                  } in this folder`}
              {currentFolder?.subtitle ? ` • ${currentFolder.subtitle}` : ""}
            </p>
          </div>
        </div>

        {/* Toolbar: Search + Scope Toggle, Select All, Layout Toggle, Upload */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Search bar + Store-Wide Scope Toggle */}
          <div className="flex items-center rounded-xl border border-border bg-card overflow-hidden focus-within:border-primary">
            <div className="relative flex items-center flex-1 sm:w-48">
              <Search className="absolute left-2.5 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder={
                  searchAllFolders
                    ? "Search entire store..."
                    : "Search folder..."
                }
                className="w-full bg-transparent pl-8 pr-6 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange("")}
                  className="absolute right-1.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onToggleSearchAllFolders(!searchAllFolders)}
              className={`flex items-center gap-1 border-l border-border px-2.5 py-1.5 text-[11px] font-semibold transition-colors shrink-0 ${
                searchAllFolders
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              title={
                searchAllFolders
                  ? "Searching across ALL store & customer folders"
                  : "Searching only inside current folder (click to search all folders)"
              }
            >
              <Globe className="w-3 h-3" />
              <span>All Folders</span>
            </button>
          </div>

          {/* Select all button */}
          {!isFolderLocked && selectableFiles.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                allSelected
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              title="Select all loaded images"
            >
              {allSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-primary" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Select All</span>
            </button>
          )}

          {/* Refresh button */}
          <button
            type="button"
            onClick={onRefresh}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            title="Refresh files"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`}
            />
          </button>

          {/* Grid / List toggle */}
          <div className="flex items-center rounded-xl border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                viewMode === "grid"
                  ? "bg-primary text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                viewMode === "list"
                  ? "bg-primary text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <ListIcon className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Upload Button */}
          {!isFolderLocked && (
            <button
              type="button"
              onClick={onUploadClick}
              className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-primary/90 transition-all active:scale-95"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Images</span>
            </button>
          )}
        </div>
      </div>

      {/* Locked Customer Banner */}
      {!isGlobalSearchActive && isFolderLocked && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            This customer profile is locked. Images can be viewed and downloaded,
            but uploads, moves, and deletions are disabled until unlocked in
            Customer Profiles.
          </span>
        </div>
      )}

      {/* Main Files Display */}
      <div className="flex-1 overflow-y-auto pt-4 custom-scrollbar">
        {isLoading && files.length === 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div
                key={i}
                className="aspect-square rounded-xl border border-border/60 bg-muted/40 animate-pulse"
              />
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted/80 text-muted-foreground mb-4">
              <ImageIcon className="w-8 h-8 opacity-60" />
            </div>
            <h3 className="text-base font-bold text-foreground">
              {searchQuery
                ? "No matching images found"
                : "No images in this folder yet"}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              {searchQuery
                ? searchAllFolders
                  ? `No images across this store matched "${searchQuery}".`
                  : `No images in this folder matched "${searchQuery}". Try enabling "All Folders" to search the entire store.`
                : isPublic
                ? "Upload unsorted photos here, then drag and drop them onto Store Folders or Customer Profiles."
                : isCustomer
                ? "No documents uploaded for this customer yet. Drag images here or upload directly to sync with their Customer Profile."
                : "This folder is currently empty. Drag images from public or upload new ones."}
            </p>
            <div className="mt-5 flex items-center gap-3 flex-wrap justify-center">
              {searchQuery && !searchAllFolders && (
                <button
                  type="button"
                  onClick={() => onToggleSearchAllFolders(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Search All Store Folders</span>
                </button>
              )}
              {!isFolderLocked && !searchQuery && (
                <button
                  type="button"
                  onClick={onUploadClick}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary/90 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    Upload to {currentFolder?.displayName || currentFolderName}
                  </span>
                </button>
              )}
              {!isPublic && (
                <button
                  type="button"
                  onClick={onBackToPublicClick}
                  className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                >
                  View Public Unsorted
                </button>
              )}
            </div>
          </div>
        ) : viewMode === "grid" ? (
          <div className="pb-16">
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {files.map((file) => (
                <FileCard
                  key={file.id}
                  file={file}
                  isSelected={selectedIds.has(file.id)}
                  showFolderBadge={isGlobalSearchActive}
                  onToggleSelect={toggleSelectOne}
                  onPreview={onPreviewFile}
                  onDelete={onDeleteFile}
                  onMoveToFolder={onMoveFile}
                  availableFolders={availableFolders}
                  onDragStart={onDragStart}
                  onRotate={onRotateFile}
                />
              ))}
            </div>

            {/* Infinite Scroll Sentinel */}
            <div ref={sentinelRef} className="mt-6 flex justify-center">
              {isFetchingNextPage ? (
                <div className="flex items-center gap-2 rounded-full bg-muted px-4 py-1.5 text-xs font-medium text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                  <span>Loading more images...</span>
                </div>
              ) : hasNextPage ? (
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="rounded-xl border border-border bg-card px-4 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                >
                  Load more ({files.length} of {totalFilesCount})
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          /* List View */
          <div className="space-y-2 pb-16">
            {files.map((file) => {
              const friendlyName = getFriendlyName(file);
              return (
                <div
                  key={file.id}
                  draggable={!file.isLocked}
                  onDragStart={(e) => {
                    if (file.isLocked) {
                      e.preventDefault();
                      return;
                    }
                    onDragStart(e, file);
                  }}
                  onClick={() => onPreviewFile(file)}
                  className={`
                    group flex items-center justify-between rounded-xl border p-2.5 transition-all
                    ${file.isLocked ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}
                    ${
                      selectedIds.has(file.id)
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : "border-border/60 bg-card hover:border-border hover:bg-muted/30"
                    }
                  `}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {!file.isLocked && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectOne(file.id);
                        }}
                        className={`flex h-5 w-5 items-center justify-center rounded border transition-colors shrink-0 ${
                          selectedIds.has(file.id)
                            ? "border-primary bg-primary text-white"
                            : "border-border bg-background hover:border-primary"
                        }`}
                      >
                        {selectedIds.has(file.id) && (
                          <CheckSquare className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}

                    <img
                      src={file.url}
                      alt={friendlyName}
                      loading="lazy"
                      decoding="async"
                      className="h-10 w-10 rounded-lg object-cover border border-border shrink-0 bg-muted"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-xs font-semibold text-foreground"
                          title={friendlyName}
                        >
                          {friendlyName}
                        </p>
                        {isGlobalSearchActive && file.folderLabel && (
                          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground shrink-0">
                            <Folder className="w-2.5 h-2.5" />
                            {file.folderLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {file.size > 0 ? `${formatFileSize(file.size)} • ` : ""}
                        {new Date(file.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onRotateFile && !file.isLocked && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRotateFile(file, 90);
                        }}
                        title="Rotate 90° CW"
                        className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                      >
                        <RotateCw className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewFile(file);
                      }}
                      className="rounded-lg px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10 transition-colors"
                    >
                      Preview
                    </button>
                  </div>
                </div>
              );
            })}

            <div ref={sentinelRef} className="pt-4 flex justify-center">
              {isFetchingNextPage ? (
                <div className="flex items-center gap-2 rounded-full bg-muted px-4 py-1.5 text-xs font-medium text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                  <span>Loading more images...</span>
                </div>
              ) : hasNextPage ? (
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="rounded-xl border border-border bg-card px-4 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                >
                  Load more ({files.length} of {totalFilesCount})
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {/* Floating Multi-Selection Action Bar */}
      <FileSelectionBar
        selectedCount={selectedIds.size}
        availableFolders={availableFolders}
        currentFolder={isGlobalSearchActive ? "__all__" : currentFolderName}
        onClearSelection={clearSelection}
        onMoveSelected={handleBulkMove}
        onDeleteSelected={handleBulkDelete}
      />
    </div>
  );
};
