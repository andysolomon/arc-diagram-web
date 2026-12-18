import { Effect } from "effect";
import { DiagramRenderError } from "../errors.ts";

/**
 * Rasterizes a standalone SVG string to a 2x DPI PNG Blob using the browser's Canvas 2D API.
 */
export const renderSvgToPngBlob = (
  svg: string,
  width: number,
  height: number,
  scale = 2,
): Effect.Effect<Blob, DiagramRenderError> =>
  Effect.tryPromise({
    try: async () => {
      const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.decoding = "async";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Browser failed to decode SVG for PNG export"));
        image.src = encoded;
      });
      const canvas = document.createElement("canvas");
      const outW = Math.max(1, Math.round(width * scale));
      const outH = Math.max(1, Math.round(height * scale));
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (ctx === null) {
        throw new Error("2D canvas context unavailable");
      }
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((result) => resolve(result), "image/png"),
      );
      if (blob === null) {
        throw new Error("Canvas failed to produce PNG blob");
      }
      return blob;
    },
    catch: (cause) =>
      new DiagramRenderError({
        stage: "png",
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });

export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const triggerTextDownload = (content: string, mimeType: string, filename: string): void => {
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, filename);
};
