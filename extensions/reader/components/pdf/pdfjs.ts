/**
 * pdf.js, loaded once on the client. The worker comes from the CDN build of
 * the SAME version we import (the speed reader's convention) — a mismatched
 * worker refuses to run.
 */

import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export type PdfDocument = PDFDocumentProxy;
export type PdfPage = PDFPageProxy;
type PdfJs = typeof import("pdfjs-dist");

let loading: Promise<PdfJs> | null = null;

export function loadPdfjs(): Promise<PdfJs> {
  loading ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
    return pdfjs;
  });
  return loading;
}
