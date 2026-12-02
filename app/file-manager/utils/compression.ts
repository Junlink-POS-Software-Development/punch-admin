export interface CompressionResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  savingsPercentage: number;
  previewUrl: string;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Compresses an image file to WebP on the client using native browser canvas decoding.
 */
export async function compressImageToWebP(
  file: File,
  onProgress?: (progress: number) => void
): Promise<CompressionResult> {
  const originalSize = file.size;

  if (file.type === "image/svg+xml" || file.type === "image/gif") {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savingsPercentage: 0,
      previewUrl: URL.createObjectURL(file),
    };
  }

  onProgress?.(25);
  const compressedBlob = await canvasCompressToWebP(file, 1600, 0.75);
  onProgress?.(100);

  const nameParts = file.name.split(".");
  const baseName =
    nameParts.length > 1 ? nameParts.slice(0, -1).join(".") : file.name;
  const webpFileName = `${baseName}.webp`;

  const compressedFile = new File([compressedBlob], webpFileName, {
    type: "image/webp",
    lastModified: Date.now(),
  });

  const compressedSize = compressedFile.size;
  const savings = Math.max(
    0,
    Math.round(((originalSize - compressedSize) / originalSize) * 100)
  );

  return {
    file: compressedFile,
    originalSize,
    compressedSize,
    savingsPercentage: savings,
    previewUrl: URL.createObjectURL(compressedFile),
  };
}

function canvasCompressToWebP(
  file: File,
  maxDimension = 1600,
  quality = 0.75
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxDimension) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        }
      } else if (height > maxDimension) {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return reject(new Error("Failed to get 2D canvas context"));
      }

      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Canvas WebP conversion failed"));
        },
        "image/webp",
        quality
      );
    };

    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };

    img.src = objectUrl;
  });
}
