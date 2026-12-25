export interface CompressedImage {
  dataUrl: string;
  width: number;
  height: number;
  sizeKB: number;
}

/**
 * Resizes and compresses a problem photo/screenshot in-browser to keep vision
 * uploads fast, sharp enough for math/physics OCR, and well within WS/sessionStorage limits.
 */
export function compressImageToDataUrl(
  file: Blob,
  maxDim = 1600,
  quality = 0.85
): Promise<CompressedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("无法解析该图片格式"));
      img.onload = () => {
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("浏览器不支持 Canvas 压缩"));
          return;
        }
        // White background so transparent PNG formulas remain crisp for OCR
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        const sizeKB = Math.round((dataUrl.length * 3) / 4 / 1024);
        resolve({ dataUrl, width: w, height: h, sizeKB });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
