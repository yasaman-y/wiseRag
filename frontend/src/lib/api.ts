const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:5000";

export type GraphNode = { id: string; label: string; name: string };
export type GraphEdge = { source: string; type: string; target: string };

export type GraphSnapshot = {
  graph: string;
  node_count: number;
  edge_count: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  ui?: string;
  error?: string;
};

export type UploadProgress = {
  /** 0–100 overall estimate */
  percent: number;
  /** upload | indexing | done */
  phase: "upload" | "indexing" | "done";
};

export type UploadResult = {
  message: string;
  filename: string;
  node_count: number;
  edge_count: number;
};

export type UploadHandle = {
  promise: Promise<UploadResult>;
  abort: () => void;
};

export type RagToolApi = "falkordb" | "neo4j" | "vector" | "all";

function pickErrorMessage(data: Record<string, unknown>, fallback: string) {
  const detail = data.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        typeof item === "object" && item && "msg" in item
          ? String((item as { msg: unknown }).msg)
          : String(item),
      )
      .join("; ");
  }
  if (typeof data.error === "string") return data.error;
  if (typeof data.message === "string") return data.message;
  return fallback;
}

async function readErrorFromXhr(xhr: XMLHttpRequest): Promise<string> {
  try {
    const data = JSON.parse(xhr.responseText || "{}") as Record<string, unknown>;
    return pickErrorMessage(data, xhr.statusText || "Request failed");
  } catch {
    return xhr.statusText || "Request failed";
  }
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as Record<string, unknown>;
    return pickErrorMessage(data, res.statusText);
  } catch {
    return res.statusText || "Request failed";
  }
}

/**
 * Upload PDF with progress + abort:
 * - 0–35%: real browser upload progress
 * - 35–95%: indexing wait (server GraphRAG) — estimated creep
 * - 100%: done
 */
export function uploadPdf(
  file: File,
  onProgress?: (p: UploadProgress) => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  let indexTimer: ReturnType<typeof setInterval> | null = null;
  let indexPercent = 35;
  let aborted = false;

  const clearIndexTimer = () => {
    if (indexTimer) {
      clearInterval(indexTimer);
      indexTimer = null;
    }
  };

  const promise = new Promise<UploadResult>((resolve, reject) => {
    const body = new FormData();
    body.append("file", file);

    const startIndexingEstimate = () => {
      if (aborted) return;
      onProgress?.({ percent: 35, phase: "indexing" });
      indexTimer = setInterval(() => {
        const remain = 95 - indexPercent;
        indexPercent += Math.max(0.15, remain * 0.035);
        if (indexPercent > 95) indexPercent = 95;
        onProgress?.({
          percent: Math.round(indexPercent),
          phase: "indexing",
        });
      }, 800);
    };

    xhr.upload.onprogress = (event) => {
      if (aborted) return;
      if (!event.lengthComputable) {
        onProgress?.({ percent: 10, phase: "upload" });
        return;
      }
      const uploadPct = Math.round((event.loaded / event.total) * 35);
      onProgress?.({ percent: Math.min(35, uploadPct), phase: "upload" });
    };

    xhr.upload.onload = () => {
      startIndexingEstimate();
    };

    xhr.onerror = () => {
      clearIndexTimer();
      reject(new Error("Network error while uploading"));
    };

    xhr.onabort = () => {
      clearIndexTimer();
      reject(new DOMException("Upload stopped by user", "AbortError"));
    };

    xhr.onload = async () => {
      clearIndexTimer();
      if (aborted) {
        reject(new DOMException("Upload stopped by user", "AbortError"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ percent: 100, phase: "done" });
        try {
          resolve(JSON.parse(xhr.responseText) as UploadResult);
        } catch {
          reject(new Error("Invalid response from server"));
        }
        return;
      }
      reject(new Error(await readErrorFromXhr(xhr)));
    };

    xhr.open("POST", `${API_URL}/upload`);
    onProgress?.({ percent: 0, phase: "upload" });
    xhr.send(body);
  });

  return {
    promise,
    abort: () => {
      aborted = true;
      clearIndexTimer();
      xhr.abort();
    },
  };
}

export async function fetchGraph(): Promise<GraphSnapshot> {
  const res = await fetch(`${API_URL}/graph`, { cache: "no-store" });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function chatWithGraph(message: string): Promise<string> {
  const res = await fetch(`${API_URL}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = await res.json();
  return String(data.response ?? "");
}

export async function deleteBackendGraph(
  tool: RagToolApi,
  options?: { clearFiles?: boolean },
): Promise<{ message: string; tool: string; cleared: string[] }> {
  const params = new URLSearchParams({ tool });
  if (options?.clearFiles) params.set("clear_files", "1");
  const res = await fetch(`${API_URL}/graph?${params}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export { API_URL };
