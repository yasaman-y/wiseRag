/**
 * Upload sessions live outside React so switching Documents/Graph/Chat
 * (or remounting the workspace) does not cancel XHR or lose progress %.
 */
import { cancelUploadIndex, uploadPdf, type UploadProgress, type UploadResult } from "./api";
import type { DocumentItem, RagTool } from "./types";

export type UploadSessionStatus =
  | "uploading"
  | "indexing"
  | "done"
  | "error"
  | "cancelled";

export type UploadSession = {
  id: string;
  kbId: string;
  graph: string;
  chunking?: string;
  fileName: string;
  sizeLabel: string;
  progress: UploadProgress;
  status: UploadSessionStatus;
  error?: string;
  startedAt: number;
  abort: () => void;
};

type Listener = () => void;

const sessions = new Map<string, UploadSession>();
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

function sizeLabelFor(file: File): string {
  return file.size > 1024 * 1024
    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(file.size / 1024))} KB`;
}

export function subscribeUploadSessions(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getUploadSessions(): UploadSession[] {
  return Array.from(sessions.values());
}

export function getUploadSessionsForKb(kbId: string): UploadSession[] {
  return getUploadSessions().filter((s) => s.kbId === kbId);
}

export function getActiveUploadForKb(kbId: string): UploadSession | undefined {
  const list = getUploadSessionsForKb(kbId);
  return (
    list.find((s) => s.status === "uploading" || s.status === "indexing") ??
    list.find((s) => s.status === "done" || s.status === "error" || s.status === "cancelled")
  );
}

type DocUpdater = (
  kbId: string,
  file: {
    name: string;
    sizeLabel: string;
    status?: DocumentItem["status"];
    error?: string;
  },
) => void;

/**
 * Start (or queue) PDF uploads for a knowledge base.
 * Progress updates keep running even if the workspace tab UI unmounts.
 */
export async function startKbUploads(input: {
  kbId: string;
  graph: string;
  chunking?: string;
  tool?: RagTool;
  files: File[];
  updateDocument: DocUpdater;
}): Promise<void> {
  const { kbId, graph, chunking, tool, files, updateDocument } = input;
  if (!files.length) return;
  if (getActiveUploadForKb(kbId)) {
    throw new Error("An upload is already in progress for this knowledge base.");
  }

  const allowed = [".pdf", ".txt", ".epub", ".djvu", ".djv"];
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (!allowed.some((ext) => lower.endsWith(ext))) {
      throw new Error(
        "Supported uploads: PDF, TXT, EPUB, DJVU. Scanned PDFs need Dots.OCR running.",
      );
    }

    const sizeLabel = sizeLabelFor(file);
    const sessionId = `${kbId}:${file.name}:${Date.now()}`;

    updateDocument(kbId, {
      name: file.name,
      sizeLabel,
      status: "processing",
    });

    let abortFn = () => {};
    const session: UploadSession = {
      id: sessionId,
      kbId,
      graph,
      chunking,
      fileName: file.name,
      sizeLabel,
      progress: { percent: 0, phase: "upload" },
      status: "uploading",
      startedAt: Date.now(),
      abort: () => abortFn(),
    };
    sessions.set(sessionId, session);
    emit();

    const handle = uploadPdf(file, {
      kbId,
      graph,
      chunking,
      tool: tool === "neo4j" ? "neo4j" : "falkordb",
      onProgress: (p) => {
        const current = sessions.get(sessionId);
        if (!current) return;
        current.progress = p;
        // Don't let stop-wait polls overwrite a terminal status
        if (
          current.status === "cancelled" ||
          current.status === "error" ||
          current.status === "done"
        ) {
          emit();
          return;
        }
        current.status =
          p.phase === "indexing"
            ? "indexing"
            : p.phase === "done"
              ? "done"
              : "uploading";
        emit();
      },
    });
    abortFn = handle.abort;

    try {
      await handle.promise;
      const current = sessions.get(sessionId);
      if (current) {
        current.progress = { percent: 100, phase: "done" };
        current.status = "done";
        emit();
      }
      updateDocument(kbId, {
        name: file.name,
        sizeLabel,
        status: "ready",
      });
    } catch (err) {
      const aborted =
        err instanceof DOMException && err.name === "AbortError";
      const current = sessions.get(sessionId);
      if (current) {
        current.status = aborted ? "cancelled" : "error";
        current.error = aborted
          ? err instanceof Error && err.message
            ? err.message
            : "Upload stopped — this document was removed from the graph."
          : err instanceof Error
            ? err.message
            : "Upload failed";
        emit();
      }
      updateDocument(kbId, {
        name: file.name,
        sizeLabel,
        status: aborted ? "cancelled" : "error",
        error: aborted
          ? err instanceof Error && err.message
            ? err.message
            : "Upload stopped — this document was removed from the graph."
          : err instanceof Error
            ? err.message
            : "Upload failed",
      });
      if (!aborted) throw err;
      break;
    } finally {
      // Keep failed/cancelled sessions so Indexed/Documents can show status;
      // drop successful ones quickly after the 100% flash.
      const delay =
        sessions.get(sessionId)?.status === "error" ||
        sessions.get(sessionId)?.status === "cancelled"
          ? 120_000
          : 1_500;
      window.setTimeout(() => {
        sessions.delete(sessionId);
        emit();
      }, delay);
    }
  }
}

export function abortKbUploads(kbId: string) {
  for (const session of getUploadSessionsForKb(kbId)) {
    if (session.status === "uploading" || session.status === "indexing") {
      // Backend stop first (Graphiti keeps going if we only abort XHR)
      void cancelUploadIndex({ kbId: session.kbId, graph: session.graph });
      session.abort();
    }
  }
}
