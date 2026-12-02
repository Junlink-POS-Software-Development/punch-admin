"use client";

import React, { useState, useMemo } from "react";
import { FolderItem } from "../types";
import {
  Folder,
  FolderPlus,
  FolderOpen,
  MoreVertical,
  Edit2,
  Trash2,
  Layers,
  Sparkles,
  Inbox,
  Search,
  X,
  User,
  Lock,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
} from "lucide-react";

interface FolderListProps {
  folders: FolderItem[];
  activeFolder: string;
  onSelectFolder: (folderName: string) => void;
  onCreateFolderClick: () => void;
  onRenameFolderClick: (folder: FolderItem) => void;
  onDeleteFolderClick: (folder: FolderItem) => void;
  onDropOnFileFolder: (targetFolder: string) => void;
  draggedFileName: string | null;
}

export const FolderList: React.FC<FolderListProps> = ({
  folders,
  activeFolder,
  onSelectFolder,
  onCreateFolderClick,
  onRenameFolderClick,
  onDeleteFolderClick,
  onDropOnFileFolder,
  draggedFileName,
}) => {
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [menuOpenFolderId, setMenuOpenFolderId] = useState<string | null>(null);
  const [folderQuery, setFolderQuery] = useState("");
  const [showEmptyCustomers, setShowEmptyCustomers] = useState(false);
  const [isCustomersExpanded, setIsCustomersExpanded] = useState(true);

  const normalizedQuery = folderQuery.trim().toLowerCase();

  const publicFolder = useMemo(
    () => folders.find((f) => f.kind === "public" || f.isPublic),
    [folders]
  );

  const customFolders = useMemo(() => {
    const base = folders.filter((f) => f.kind === "custom");
    if (!normalizedQuery) return base;
    return base.filter((f) =>
      f.displayName.toLowerCase().includes(normalizedQuery)
    );
  }, [folders, normalizedQuery]);

  const allCustomerFolders = useMemo(
    () => folders.filter((f) => f.kind === "customer"),
    [folders]
  );

  const emptyCustomerCount = useMemo(
    () => allCustomerFolders.filter((f) => f.fileCount === 0).length,
    [allCustomerFolders]
  );

  const visibleCustomerFolders = useMemo(() => {
    return allCustomerFolders.filter((f) => {
      const matchesSearch =
        !normalizedQuery ||
        f.displayName.toLowerCase().includes(normalizedQuery) ||
        (f.subtitle && f.subtitle.toLowerCase().includes(normalizedQuery));

      if (!matchesSearch) return false;

      // Always keep active folder visible; show empty profiles if toggled or actively searched
      if (activeFolder === f.name) return true;
      if (showEmptyCustomers || normalizedQuery) return true;
      return f.fileCount > 0;
    });
  }, [allCustomerFolders, normalizedQuery, showEmptyCustomers, activeFolder]);

  const handleDragOver = (
    e: React.DragEvent,
    folderName: string,
    isLocked?: boolean
  ) => {
    if (isLocked) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverFolder !== folderName) {
      setDragOverFolder(folderName);
    }
  };

  const handleDragLeave = (e: React.DragEvent, folderName: string) => {
    e.preventDefault();
    if (dragOverFolder === folderName) {
      setDragOverFolder(null);
    }
  };

  const handleDrop = (
    e: React.DragEvent,
    folderName: string,
    isLocked?: boolean
  ) => {
    e.preventDefault();
    setDragOverFolder(null);
    if (isLocked) return;
    onDropOnFileFolder(folderName);
  };

  return (
    <div className="flex h-full flex-col border-r border-border bg-card/60 p-4">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-3 border-b border-border">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary" />
          <span className="text-sm font-bold text-foreground">Folders</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {1 +
              folders.filter((f) => f.kind === "custom").length +
              visibleCustomerFolders.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onCreateFolderClick}
          className="flex items-center gap-1.5 rounded-xl bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors active:scale-95 shadow-sm"
          title="Create a new folder"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          <span>New Folder</span>
        </button>
      </div>

      {/* Folder Search Bar */}
      <div className="relative mt-3">
        <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5 pointer-events-none" />
        <input
          type="text"
          value={folderQuery}
          onChange={(e) => setFolderQuery(e.target.value)}
          placeholder="Filter folders & customers..."
          className="w-full rounded-xl border border-border bg-background/80 pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        />
        {folderQuery && (
          <button
            type="button"
            onClick={() => setFolderQuery("")}
            className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
            title="Clear filter"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Drag & Drop Hint Banner */}
      {draggedFileName && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 p-2.5 text-xs text-primary animate-pulse">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="truncate">Drop on any unlocked folder below</span>
        </div>
      )}

      {/* Folder Items Container */}
      <div className="mt-3 flex-1 space-y-2 overflow-y-auto pr-1 custom-scrollbar">
        {/* Default Public Folder */}
        {publicFolder && (
          <div
            onDragOver={(e) => handleDragOver(e, publicFolder.name)}
            onDragLeave={(e) => handleDragLeave(e, publicFolder.name)}
            onDrop={(e) => handleDrop(e, publicFolder.name)}
            onClick={() => onSelectFolder(publicFolder.name)}
            className={`
              group relative flex items-center justify-between rounded-xl border p-2.5 cursor-pointer transition-all duration-200
              ${
                dragOverFolder === publicFolder.name
                  ? "border-primary bg-primary/15 ring-2 ring-primary scale-[1.02] shadow-lg"
                  : activeFolder === publicFolder.name
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border/70 bg-card hover:border-border hover:bg-muted/40 text-foreground"
              }
            `}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors shrink-0 ${
                  activeFolder === publicFolder.name
                    ? "bg-primary text-white"
                    : "bg-muted text-muted-foreground group-hover:text-foreground"
                }`}
              >
                <Inbox className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-bold text-foreground">
                    public
                  </span>
                  <span className="rounded bg-primary/20 px-1.5 py-0.2 text-[9px] font-semibold text-primary">
                    Default
                  </span>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Unsorted images
                </p>
              </div>
            </div>

            <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {publicFolder.fileCount}
            </span>
          </div>
        )}

        {/* Store Custom Folders Section */}
        <div className="pt-2 flex items-center justify-between px-1">
          <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
            Store Folders
          </span>
          <span className="text-[10px] text-muted-foreground">
            {customFolders.length}
          </span>
        </div>

        {customFolders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 p-4 text-center">
            <p className="text-xs font-medium text-muted-foreground">
              {normalizedQuery ? "No matching store folders" : "No custom folders yet"}
            </p>
            {!normalizedQuery && (
              <button
                type="button"
                onClick={onCreateFolderClick}
                className="mt-1.5 text-xs font-semibold text-primary hover:underline"
              >
                + Create folder
              </button>
            )}
          </div>
        ) : (
          customFolders.map((folder) => {
            const isActive = activeFolder === folder.name;
            const isDragTarget = dragOverFolder === folder.name;

            return (
              <div
                key={folder.id}
                onDragOver={(e) => handleDragOver(e, folder.name)}
                onDragLeave={(e) => handleDragLeave(e, folder.name)}
                onDrop={(e) => handleDrop(e, folder.name)}
                onClick={() => onSelectFolder(folder.name)}
                className={`
                  group relative flex items-center justify-between rounded-xl border p-2.5 cursor-pointer transition-all duration-200
                  ${
                    isDragTarget
                      ? "border-primary bg-primary/20 ring-2 ring-primary scale-[1.02] shadow-lg"
                      : isActive
                      ? "border-primary/40 bg-primary/10 text-primary shadow-sm"
                      : "border-border/60 bg-card hover:border-border hover:bg-muted/40 text-foreground"
                  }
                `}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                      isActive
                        ? "bg-primary text-white"
                        : "bg-muted text-muted-foreground group-hover:text-foreground"
                    }`}
                  >
                    {isActive ? (
                      <FolderOpen className="w-4 h-4" />
                    ) : (
                      <Folder className="w-4 h-4" />
                    )}
                  </div>
                  <span
                    className="truncate text-xs font-semibold text-foreground"
                    title={folder.displayName}
                  >
                    {folder.displayName}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    {folder.fileCount}
                  </span>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpenFolderId(
                          menuOpenFolderId === folder.id ? null : folder.id
                        );
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>

                    {menuOpenFolderId === folder.id && (
                      <>
                        <div
                          className="fixed inset-0 z-30"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenFolderId(null);
                          }}
                        />
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 top-full mt-1 z-40 w-36 rounded-xl border border-border bg-card dark:bg-slate-900 p-1 shadow-xl animate-in zoom-in-95 duration-150"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenFolderId(null);
                              onRenameFolderClick(folder);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-muted transition-colors text-left"
                          >
                            <Edit2 className="w-3.5 h-3.5 text-muted-foreground" />
                            <span>Rename</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenFolderId(null);
                              onDeleteFolderClick(folder);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-red-500 hover:bg-red-500/10 transition-colors text-left"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Customer Registration Profiles Section */}
        <div className="pt-3 border-t border-border/50">
          <div className="flex items-center justify-between px-1 mb-1.5">
            <button
              type="button"
              onClick={() => setIsCustomersExpanded((prev) => !prev)}
              className="flex items-center gap-1 text-[10px] font-bold tracking-wider text-muted-foreground uppercase hover:text-foreground transition-colors"
            >
              {isCustomersExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>Customer Profiles</span>
              <span className="ml-1 rounded-full bg-muted px-1.5 py-0.2 text-[9px] font-semibold">
                {visibleCustomerFolders.length}
              </span>
            </button>

            {emptyCustomerCount > 0 && (
              <button
                type="button"
                onClick={() => setShowEmptyCustomers((prev) => !prev)}
                className={`flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                  showEmptyCustomers
                    ? "bg-primary/15 text-primary"
                    : "bg-muted/70 text-muted-foreground hover:text-foreground"
                }`}
                title={
                  showEmptyCustomers
                    ? "Hide customer profiles with 0 images"
                    : `Show ${emptyCustomerCount} customer profiles with 0 images`
                }
              >
                {showEmptyCustomers ? (
                  <>
                    <EyeOff className="w-3 h-3" />
                    <span>Hide empty</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    <span>+{emptyCustomerCount} empty</span>
                  </>
                )}
              </button>
            )}
          </div>

          {isCustomersExpanded && (
            <div className="space-y-1.5">
              {visibleCustomerFolders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/60 p-3.5 text-center">
                  <p className="text-[11px] text-muted-foreground">
                    {allCustomerFolders.length === 0
                      ? "No customer profiles registered yet"
                      : normalizedQuery
                      ? "No matching customer profiles"
                      : "No customer profiles with uploaded images"}
                  </p>
                  {!showEmptyCustomers &&
                    !normalizedQuery &&
                    emptyCustomerCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowEmptyCustomers(true)}
                        className="mt-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        Show {emptyCustomerCount} empty{" "}
                        {emptyCustomerCount === 1 ? "profile" : "profiles"}
                      </button>
                    )}
                </div>
              ) : (
                visibleCustomerFolders.map((folder) => {
                  const isActive = activeFolder === folder.name;
                  const isDragTarget = dragOverFolder === folder.name;

                  return (
                    <div
                      key={folder.id}
                      onDragOver={(e) =>
                        handleDragOver(e, folder.name, folder.isLocked)
                      }
                      onDragLeave={(e) => handleDragLeave(e, folder.name)}
                      onDrop={(e) =>
                        handleDrop(e, folder.name, folder.isLocked)
                      }
                      onClick={() => onSelectFolder(folder.name)}
                      className={`
                        group relative flex items-center justify-between rounded-xl border p-2 cursor-pointer transition-all duration-150
                        ${
                          isDragTarget
                            ? "border-primary bg-primary/20 ring-2 ring-primary scale-[1.01] shadow-md"
                            : isActive
                            ? "border-primary/40 bg-primary/10 text-primary shadow-sm"
                            : "border-border/60 bg-card hover:border-border hover:bg-muted/40 text-foreground"
                        }
                      `}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors shrink-0 ${
                            isActive
                              ? "bg-primary text-white"
                              : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          <User className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span
                              className="truncate text-xs font-semibold text-foreground"
                              title={folder.displayName}
                            >
                              {folder.displayName}
                            </span>
                            {folder.isLocked && (
                              <span title="Customer profile is locked">
                                <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                              </span>
                            )}
                          </div>
                          {folder.subtitle && (
                            <p className="truncate text-[10px] text-muted-foreground">
                              {folder.subtitle}
                            </p>
                          )}
                        </div>
                      </div>

                      <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground shrink-0 ml-1.5">
                        {folder.fileCount}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
