const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:5000";

export type GraphNode = { id: string; label: string; name: string };
export type GraphEdge = { source: string; type: string; target: string };

export type RagToolApi = "falkordb" | "neo4j" | "vector" | "all";

export type GraphSnapshot = {
  graph: string;
  tool?: RagToolApi;
  node_count: number;
  edge_count: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  ui?: string;
  ui_label?: string;
  message?: string;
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
  graph?: string;
  chunking?: string;
  chunk_count?: number;
  node_count: number;
  edge_count: number;
};

export type UploadHandle = {
  promise: Promise<UploadResult>;
  abort: () => void;
};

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

function networkErrorMessage(err: unknown, action: string): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (
    raw === "Failed to fetch" ||
    raw === "NetworkError when attempting to fetch resource." ||
    raw.includes("NetworkError")
  ) {
    return new Error(
      `Cannot reach Wise API at ${API_URL} (${action}). Start it with: python app/src/main.py`,
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

export async function registerKnowledgeBase(input: {
  kbId: string;
  name?: string;
  graph: string;
  chunking?: string;
}): Promise<{ graph: string; chunking?: string }> {
  try {
    const res = await fetch(`${API_URL}/knowledge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kb_id: input.kbId,
        name: input.name,
        graph: input.graph,
        chunking: input.chunking,
      }),
    });
    if (!res.ok) throw new Error(await readError(res));
    const data = (await res.json()) as { graph: string; chunking?: string };
    return { graph: data.graph, chunking: data.chunking };
  } catch (err) {
    throw networkErrorMessage(err, "create knowledge base");
  }
}

/**
 * Upload PDF with progress + abort into a specific KB graph:
 * - 0–35%: real browser upload progress
 * - 35–95%: indexing wait (server GraphRAG) — estimated creep
 * - 100%: done
 */
export function uploadPdf(
  file: File,
  options: {
    kbId: string;
    graph: string;
    chunking?: string;
    onProgress?: (p: UploadProgress) => void;
  },
): UploadHandle {
  const { kbId, graph, chunking, onProgress } = options;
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
    body.append("kb_id", kbId);
    body.append("graph", graph);
    if (chunking) body.append("chunking", chunking);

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

export async function fetchGraph(
  tool: RagToolApi = "falkordb",
  options?: { kbId?: string; graph?: string },
): Promise<GraphSnapshot> {
  try {
    const params = new URLSearchParams({ tool });
    if (options?.kbId) params.set("kb_id", options.kbId);
    if (options?.graph) params.set("graph", options.graph);
    const res = await fetch(`${API_URL}/graph?${params}`, { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res));
    return res.json();
  } catch (err) {
    throw networkErrorMessage(err, "load graph");
  }
}

export async function chatWithGraph(
  message: string,
  options: { kbId: string; graph: string },
): Promise<string> {
  try {
    const res = await fetch(`${API_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        kb_id: options.kbId,
        graph: options.graph,
      }),
    });
    if (!res.ok) throw new Error(await readError(res));
    const data = await res.json();
    return String(data.response ?? "");
  } catch (err) {
    throw networkErrorMessage(err, "chat");
  }
}

export async function deleteBackendGraph(
  tool: RagToolApi,
  options?: { clearFiles?: boolean; kbId?: string; graph?: string },
): Promise<{
  message: string;
  tool: string;
  cleared: string[];
  warnings?: string[];
  graph?: string;
}> {
  const params = new URLSearchParams({ tool });
  if (options?.clearFiles) params.set("clear_files", "1");
  if (options?.kbId) params.set("kb_id", options.kbId);
  if (options?.graph) params.set("graph", options.graph);
  try {
    const res = await fetch(`${API_URL}/graph?${params}`, { method: "DELETE" });
    if (!res.ok) throw new Error(await readError(res));
    return res.json();
  } catch (err) {
    throw networkErrorMessage(err, "delete graph");
  }
}

export { API_URL };
