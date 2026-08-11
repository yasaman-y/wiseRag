const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:5000";

export type GraphNode = {
  id: string;
  label: string;
  name: string;
  properties?: Record<string, string | number | boolean | null>;
};
export type GraphEdge = {
  id?: string;
  source: string;
  type: string;
  target: string;
  properties?: Record<string, string | number | boolean | null>;
};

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
  /** Live status line from the server (Graphiti chunk progress, soft warnings) */
  message?: string;
  /** Recent Graphiti log lines (humanized) */
  logs?: string[];
  done?: number;
  total?: number;
};

export type IndexProgressResponse = {
  graph: string;
  filename?: string;
  phase: string;
  status: string;
  done: number;
  total: number;
  percent: number;
  message: string;
  logs: string[];
  updated_at?: number;
};

export type UploadResult = {
  message: string;
  filename: string;
  graph?: string;
  chunking?: string;
  chunk_count?: number;
  node_count: number;
  edge_count: number;
  indexed_at?: string;
  size_label?: string;
  /** Present when extract finished and Graphiti continues server-side */
  status?: string;
  async_indexing?: boolean;
  backends?: string[];
  engine?: string;
};

export type IndexedDocument = {
  id?: string;
  name: string;
  size_bytes: number;
  size_label: string;
  indexed_at: string;
  chunking?: string | null;
  chunk_count?: number | null;
  node_count?: number | null;
  edge_count?: number | null;
  status?: string;
  action?: string;
  action_label?: string;
  error?: string | null;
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
  timeoutMs?: number;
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
      signal: AbortSignal.timeout(input.timeoutMs ?? 8_000),
    });
    if (!res.ok) throw new Error(await readError(res));
    const data = (await res.json()) as { graph: string; chunking?: string };
    return { graph: data.graph, chunking: data.chunking };
  } catch (err) {
    throw networkErrorMessage(err, "create knowledge base");
  }
}

/**
 * Ask the API to stop Graphiti indexing for this knowledge graph.
 * Safe to call even if no job is running.
 */
export async function cancelUploadIndex(options: {
  kbId: string;
  graph: string;
}): Promise<void> {
  const params = new URLSearchParams({
    kb_id: options.kbId,
    graph: options.graph,
  });
  try {
    const res = await fetch(`${API_URL}/upload/cancel?${params}`, {
      method: "POST",
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn("upload/cancel failed", res.status);
    }
  } catch (err) {
    console.warn("upload/cancel network error", err);
  }
}

async function waitForIndexStop(options: {
  kbId: string;
  graph: string;
  onProgress?: (p: UploadProgress) => void;
  timeoutMs?: number;
}): Promise<string> {
  const { kbId, graph, onProgress, timeoutMs = 15_000 } = options;
  const params = new URLSearchParams({ graph, kb_id: kbId });
  const deadline = Date.now() + timeoutMs;
  let lastMessage = "Stopped — cleaning up this upload…";
  let sawCancelling = false;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API_URL}/index/progress?${params}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as IndexProgressResponse;
        if (data.message) lastMessage = data.message;
        if (data.status === "cancelling") sawCancelling = true;
        onProgress?.({
          percent: Math.min(95, Math.max(35, data.percent || 35)),
          phase: "indexing",
          message: lastMessage,
          logs: data.logs,
          done: data.done,
          total: data.total,
        });
        if (
          data.status === "cancelled" ||
          data.status === "done" ||
          data.status === "error" ||
          data.phase === "cancelled" ||
          // Backend accepted stop; don't wait forever on orphan OCR threads
          (sawCancelling && data.status === "idle")
        ) {
          return lastMessage;
        }
      }
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return lastMessage;
}

/** Poll until background Graphiti finishes (upload HTTP already returned). */
async function waitForIndexComplete(options: {
  kbId: string;
  graph: string;
  onProgress?: (p: UploadProgress) => void;
  /** Return true to stop waiting (user hit Stop) */
  shouldAbort?: () => boolean;
  /** Big books can run a long time; default 3h */
  timeoutMs?: number;
}): Promise<IndexProgressResponse> {
  const {
    kbId,
    graph,
    onProgress,
    shouldAbort,
    timeoutMs = 3 * 60 * 60 * 1000,
  } = options;
  const params = new URLSearchParams({ graph, kb_id: kbId });
  const deadline = Date.now() + timeoutMs;
  let last: IndexProgressResponse = {
    graph,
    status: "running",
    phase: "indexing",
    percent: 40,
    done: 0,
    total: 0,
    message: "Graphiti indexing in background…",
    logs: [],
  };

  while (Date.now() < deadline) {
    if (shouldAbort?.()) {
      return {
        ...last,
        status: "cancelled",
        phase: "cancelled",
        message: last.message || "Upload stopped",
      };
    }
    try {
      const res = await fetch(`${API_URL}/index/progress?${params}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as IndexProgressResponse;
        last = data;
        if (data.status !== "idle" || data.message) {
          let mapped =
            typeof data.percent === "number" ? data.percent : 40;
          if (
            typeof data.done === "number" &&
            typeof data.total === "number" &&
            data.total > 0
          ) {
            mapped = 35 + (data.done / data.total) * 60;
          }
          onProgress?.({
            percent: Math.min(99, Math.max(35, mapped)),
            phase: data.status === "done" ? "done" : "indexing",
            message: data.message || "Indexing…",
            logs: data.logs,
            done: data.done,
            total: data.total,
          });
        }
        if (
          data.status === "done" ||
          data.status === "cancelled" ||
          data.status === "error" ||
          data.phase === "cancelled"
        ) {
          return data;
        }
      }
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return {
    ...last,
    status: "error",
    message: last.message || "Indexing timed out — check the Indexed tab.",
  };
}

/**
 * Upload PDF with progress + abort into a specific KB graph:
 * - 0–35%: real browser upload progress
 * - 35–95%: indexing — polls GET /index/progress for live Graphiti logs
 * - 100%: done
 */
export function uploadPdf(
  file: File,
  options: {
    kbId: string;
    graph: string;
    chunking?: string;
    tool?: RagToolApi;
    onProgress?: (p: UploadProgress) => void;
  },
): UploadHandle {
  const { kbId, graph, chunking, tool, onProgress } = options;
  const xhr = new XMLHttpRequest();
  let indexTimer: ReturnType<typeof setInterval> | null = null;
  let indexPercent = 35;
  let aborted = false;
  let stopping = false;
  let lastMessage = "";
  let lastLogs: string[] = [];
  let lastDone: number | undefined;
  let lastTotal: number | undefined;
  let serverDroveProgress = false;
  let stopMessage = "Upload stopped — this document was removed from the graph.";

  const clearIndexTimer = () => {
    if (indexTimer) {
      clearInterval(indexTimer);
      indexTimer = null;
    }
  };

  /** Never let the indexing bar jump backwards (creep vs real episode %). */
  const emitIndexingProgress = (p: Omit<UploadProgress, "phase"> & {
    phase?: UploadProgress["phase"];
  }) => {
    const next = Math.min(99, Math.max(indexPercent, p.percent));
    indexPercent = next;
    if (typeof p.done === "number") lastDone = p.done;
    if (typeof p.total === "number" && p.total > 0) lastTotal = p.total;
    onProgress?.({
      ...p,
      phase: p.phase || "indexing",
      percent: Math.round(next),
      done: lastDone,
      total: lastTotal,
      message: p.message ?? lastMessage,
      logs: p.logs ?? (lastLogs.length ? lastLogs : undefined),
    });
  };

  const promise = new Promise<UploadResult>((resolve, reject) => {
    const body = new FormData();
    body.append("file", file);
    body.append("kb_id", kbId);
    body.append("graph", graph);
    if (chunking) body.append("chunking", chunking);
    if (tool) body.append("tool", tool);

    const pollServerProgress = async () => {
      if (aborted && !stopping) return;
      try {
        const params = new URLSearchParams({ graph, kb_id: kbId });
        const res = await fetch(`${API_URL}/index/progress?${params}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as IndexProgressResponse;
        if (data.status === "idle" && !data.message) return;
        if (data.message) lastMessage = data.message;
        if (Array.isArray(data.logs) && data.logs.length) {
          lastLogs = data.logs;
        }
        const hasEpisodeProgress =
          typeof data.total === "number" &&
          data.total > 0 &&
          (data.done > 0 ||
            /episode|chunk|graphiti/i.test(data.message || ""));
        if (hasEpisodeProgress) serverDroveProgress = true;

        let mapped = typeof data.percent === "number" ? data.percent : indexPercent;
        if (
          typeof data.done === "number" &&
          typeof data.total === "number" &&
          data.total > 0
        ) {
          // Authoritative map from completed episodes (35–95)
          mapped = 35 + (data.done / data.total) * 60;
        }
        emitIndexingProgress({
          percent: mapped,
          phase: "indexing",
          message: lastMessage || undefined,
          logs: lastLogs.length ? lastLogs : undefined,
          done: data.done,
          total: data.total,
        });
      } catch {
        // Keep local creep if progress endpoint is briefly unavailable
      }
    };

    const startIndexingEstimate = () => {
      if (aborted || stopping) return;
      emitIndexingProgress({
        percent: 35,
        phase: "indexing",
        message: "Extracting text & preparing Graphiti…",
      });
      void pollServerProgress();
      indexTimer = setInterval(() => {
        if (stopping) return;
        // Soft creep only before real episode progress — and only up to 50%,
        // so we never jump to 70% then snap back when Graphiti reports 1/N.
        if (!serverDroveProgress && indexPercent < 50) {
          indexPercent += 0.15;
          if (indexPercent > 50) indexPercent = 50;
          emitIndexingProgress({
            percent: indexPercent,
            phase: "indexing",
            message: lastMessage || "Indexing — app is still working…",
            logs: lastLogs.length ? lastLogs : undefined,
          });
        }
        void pollServerProgress();
      }, 1200);
    };

    xhr.upload.onprogress = (event) => {
      if (aborted || stopping) return;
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
      if (stopping || aborted) {
        reject(new DOMException(stopMessage, "AbortError"));
        return;
      }
      reject(new Error("Network error while uploading"));
    };

    xhr.onabort = () => {
      clearIndexTimer();
      reject(new DOMException(stopMessage, "AbortError"));
    };

    xhr.onload = async () => {
      if (aborted || stopping) {
        clearIndexTimer();
        reject(new DOMException(stopMessage, "AbortError"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        let data: UploadResult;
        try {
          data = JSON.parse(xhr.responseText) as UploadResult;
        } catch {
          clearIndexTimer();
          reject(new Error("Invalid response from server"));
          return;
        }

        // Extract/chunk finished; Graphiti continues — keep polling progress
        if (data.async_indexing || data.status === "indexing") {
          emitIndexingProgress({
            percent: Math.max(indexPercent, 40),
            phase: "indexing",
            message:
              data.message ||
              "Text ready — Graphiti indexing in background…",
          });
          if (!indexTimer) startIndexingEstimate();
          const finalJob = await waitForIndexComplete({
            kbId,
            graph,
            shouldAbort: () => aborted || stopping,
            onProgress: (p) => {
              if (aborted || stopping) return;
              emitIndexingProgress(p);
            },
          });
          clearIndexTimer();
          if (aborted || stopping) {
            reject(new DOMException(stopMessage, "AbortError"));
            return;
          }
          if (
            finalJob.status === "cancelled" ||
            finalJob.phase === "cancelled"
          ) {
            reject(new DOMException(stopMessage, "AbortError"));
            return;
          }
          if (finalJob.status === "error") {
            reject(
              new Error(
                finalJob.message || "Graphiti indexing failed",
              ),
            );
            return;
          }
          onProgress?.({
            percent: 100,
            phase: "done",
            message: finalJob.message || "Indexing complete",
            logs: finalJob.logs,
            done: finalJob.done,
            total: finalJob.total,
          });
          resolve({
            ...data,
            status: "indexed",
            async_indexing: false,
            message: finalJob.message || data.message,
            node_count: data.node_count ?? 0,
            edge_count: data.edge_count ?? 0,
          });
          return;
        }

        clearIndexTimer();
        onProgress?.({
          percent: 100,
          phase: "done",
          message: "Indexing complete",
        });
        resolve(data);
        return;
      }
      clearIndexTimer();
      // 499 = server accepted stop + rollback
      if (xhr.status === 499) {
        reject(new DOMException(stopMessage, "AbortError"));
        return;
      }
      const errText = await readErrorFromXhr(xhr);
      if (/event loop is closed|stopped|cancelled/i.test(errText)) {
        reject(new DOMException(stopMessage, "AbortError"));
        return;
      }
      reject(new Error(errText));
    };

    xhr.open("POST", `${API_URL}/upload`);
    onProgress?.({ percent: 0, phase: "upload" });
    xhr.send(body);
  });

  return {
    promise,
    abort: () => {
      if (stopping || aborted) return;
      stopping = true;
      clearIndexTimer();
      emitIndexingProgress({
        percent: indexPercent,
        phase: "indexing",
        message: "Stopping Graphiti now…",
        logs: lastLogs.length ? lastLogs : undefined,
      });
      // Fire cancel immediately — do not wait before telling the server to kill the task
      void (async () => {
        await cancelUploadIndex({ kbId, graph });
        // Keep watching progress while rollback finishes (short timeout)
        stopMessage = await waitForIndexStop({
          kbId,
          graph,
          onProgress: (p) => emitIndexingProgress(p),
          timeoutMs: 20_000,
        });
        aborted = true;
        try {
          xhr.abort();
        } catch {
          // already finished
        }
      })();
    },
  };
}

export async function fetchIndexProgress(options: {
  kbId?: string;
  graph?: string;
}): Promise<IndexProgressResponse> {
  try {
    const params = new URLSearchParams();
    if (options.kbId) params.set("kb_id", options.kbId);
    if (options.graph) params.set("graph", options.graph);
    const res = await fetch(`${API_URL}/index/progress?${params}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      return {
        graph: options.graph || "",
        status: "idle",
        phase: "idle",
        percent: 0,
        done: 0,
        total: 0,
        message: "",
        logs: [],
      };
    }
    return res.json();
  } catch {
    return {
      graph: options.graph || "",
      status: "idle",
      phase: "idle",
      percent: 0,
      done: 0,
      total: 0,
      message: "",
      logs: [],
    };
  }
}

export async function fetchIndexedDocuments(options: {
  kbId?: string;
  graph?: string;
}): Promise<{ graph: string; count: number; documents: IndexedDocument[] }> {
  try {
    const params = new URLSearchParams();
    if (options.kbId) params.set("kb_id", options.kbId);
    if (options.graph) params.set("graph", options.graph);
    const res = await fetch(`${API_URL}/documents?${params}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(await readError(res));
    return res.json();
  } catch (err) {
    throw networkErrorMessage(err, "load indexed documents");
  }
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

export type ChatLlmOption = {
  id: string;
  provider: "ollama" | "gemini" | string;
  label: string;
  model: string;
  description?: string;
  default?: boolean;
};

export async function fetchChatLlms(): Promise<{
  llms: ChatLlmOption[];
  default: string;
}> {
  try {
    const res = await fetch(`${API_URL}/llms`, { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res));
    return res.json();
  } catch (err) {
    // Fallback if API is old / unreachable
    return {
      llms: [
        {
          id: "ollama",
          provider: "ollama",
          label: "Llama (Ollama)",
          model: "llama3.2:1b",
          description: "Local · llama3.2:1b",
          default: true,
        },
        {
          id: "gemini",
          provider: "gemini",
          label: "Gemini",
          model: "gemini-3.5-flash",
          description: "Cloud · Gemini",
        },
      ],
      default: "ollama",
    };
  }
}

export async function chatWithGraph(
  message: string,
  options: {
    kbId: string;
    graph: string;
    tool?: RagToolApi;
    llm?: string;
    model?: string;
  },
): Promise<string> {
  try {
    const res = await fetch(`${API_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        kb_id: options.kbId,
        graph: options.graph,
        tool: options.tool,
        llm: options.llm,
        model: options.model,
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
  options?: {
    clearFiles?: boolean;
    kbId?: string;
    graph?: string;
    /** Abort after this many ms (default 20s) so the UI never hangs forever */
    timeoutMs?: number;
  },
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
  // Also drop orphan empty Falkor graph names left in the Browser list
  params.set("purge_empty", "1");
  const timeoutMs = options?.timeoutMs ?? 60_000;
  try {
    const res = await fetch(`${API_URL}/graph?${params}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(await readError(res));
    return res.json();
  } catch (err) {
    throw networkErrorMessage(err, "delete graph");
  }
}

export { API_URL };
