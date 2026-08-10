"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileUp,
  MessageSquare,
  Network,
  Send,
  AlertTriangle,
  ExternalLink,
  Square,
  Table2,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { ProgressBar } from "@/components/ui/ProgressBar";
import {
  LoadingBlock,
  LoadingSpinner,
  TypingDots,
} from "@/components/ui/LoadingSpinner";
import { InteractiveGraphCanvas } from "@/components/graph/InteractiveGraphCanvas";
import {
  chatWithGraph,
  deleteBackendGraph,
  fetchChatLlms,
  fetchGraph,
  fetchIndexedDocuments,
  type ChatLlmOption,
  type GraphSnapshot,
  type IndexedDocument,
  type RagToolApi,
} from "@/lib/api";
import { NeuSelect } from "@/components/ui/NeuSelect";
import { useKnowledgeStore } from "@/lib/store";
import {
  abortKbUploads,
  getActiveUploadForKb,
  getUploadSessionsForKb,
  startKbUploads,
  subscribeUploadSessions,
  type UploadSession,
} from "@/lib/upload-session";
import {
  CHUNKING_LABELS,
  TOOL_LABELS,
  TYPE_LABELS,
  type ChatMessage,
  type DocumentItem,
  type KnowledgeBase,
} from "@/lib/types";

type Tab = "documents" | "indexed" | "graph" | "chat";

type IndexedRow = {
  name: string;
  size_label: string;
  indexed_at: string;
  chunk_count?: number | null;
  status: string;
  error?: string | null;
};

function formatIndexedStatus(status: string): string {
  switch (status) {
    case "indexed":
    case "ready":
    case "done":
      return "Indexed";
    case "uploading":
      return "Uploading";
    case "indexing":
      return "Indexing";
    case "processing":
      return "Processing";
    case "queued":
      return "Queued";
    case "error":
      return "Error";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

function statusBadgeTone(
  status: string,
): "accent" | "warn" | "muted" | "danger" {
  if (status === "error") return "danger";
  if (status === "cancelled") return "warn";
  if (
    status === "uploading" ||
    status === "indexing" ||
    status === "processing" ||
    status === "queued"
  ) {
    return "accent";
  }
  return "muted";
}

function normalizeDocKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/_+/g, "_");
}

function buildIndexedRows(
  indexedDocs: IndexedDocument[],
  localDocs: DocumentItem[],
  uploadSession?: UploadSession,
): IndexedRow[] {
  const byKey = new Map<string, IndexedRow>();

  // API registry is the source of truth (dedupe by normalized name)
  const apiSorted = [...indexedDocs].sort((a, b) =>
    (b.indexed_at || "").localeCompare(a.indexed_at || ""),
  );
  for (const doc of apiSorted) {
    const key = normalizeDocKey(doc.name);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, {
      name: doc.name,
      size_label: doc.size_label,
      indexed_at: doc.indexed_at,
      chunk_count: doc.chunk_count,
      status: doc.status || "indexed",
      error: doc.error || null,
    });
  }

  // Always surface local failures / in-progress uploads (even if API missed them)
  for (const doc of localDocs) {
    if (
      doc.status !== "error" &&
      doc.status !== "cancelled" &&
      doc.status !== "processing" &&
      doc.status !== "queued"
    ) {
      continue;
    }
    const key = normalizeDocKey(doc.name);
    if (!key) continue;
    const existing = byKey.get(key);
    const live =
      uploadSession && normalizeDocKey(uploadSession.fileName) === key
        ? uploadSession
        : undefined;

    let status: string = doc.status;
    if (live) {
      if (live.status === "uploading" || live.status === "indexing") {
        status = live.status;
      } else if (live.status === "error" || live.status === "cancelled") {
        status = live.status;
      } else if (live.status === "done") {
        status = "indexed";
      }
    }

    // A fresh failure wins over a prior successful index for the same file
    const errorText =
      live?.error ||
      doc.error ||
      (status === "error" ? existing?.error || "Upload failed" : null);

    byKey.set(key, {
      name: existing?.name || doc.name,
      size_label: doc.sizeLabel || existing?.size_label || "",
      indexed_at: doc.addedAt || existing?.indexed_at || new Date().toISOString(),
      chunk_count:
        status === "error" || status === "cancelled"
          ? null
          : (existing?.chunk_count ?? null),
      status,
      error: errorText,
    });
  }

  if (uploadSession) {
    const key = normalizeDocKey(uploadSession.fileName);
    if (key) {
      const existing = byKey.get(key);
      const status =
        uploadSession.status === "done" ? "indexed" : uploadSession.status;
      byKey.set(key, {
        name: existing?.name || uploadSession.fileName,
        size_label: uploadSession.sizeLabel || existing?.size_label || "",
        indexed_at:
          existing?.indexed_at ||
          new Date(uploadSession.startedAt).toISOString(),
        chunk_count:
          status === "error" || status === "cancelled"
            ? null
            : (existing?.chunk_count ?? null),
        status,
        error: uploadSession.error || existing?.error || null,
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    (b.indexed_at || "").localeCompare(a.indexed_at || ""),
  );
}

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

function formatIndexedAt(iso: string) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function toolToApi(tool: KnowledgeBase["tool"]): RagToolApi {
  if (tool === "neo4j") return "neo4j";
  if (tool === "vector") return "vector";
  return "falkordb";
}

export default function KnowledgeWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { getById, addDocument, deleteKnowledge, refresh, ready } =
    useKnowledgeStore();
  const [kb, setKb] = useState<KnowledgeBase | undefined>();
  const [kbResolved, setKbResolved] = useState(false);
  const [tab, setTab] = useState<Tab>("documents");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatLlms, setChatLlms] = useState<ChatLlmOption[]>([]);
  const [selectedLlm, setSelectedLlm] = useState("ollama");
  const [graph, setGraph] = useState<GraphSnapshot | null>(null);
  const [graphError, setGraphError] = useState("");
  const [graphLoading, setGraphLoading] = useState(false);
  const [indexedDocs, setIndexedDocs] = useState<IndexedDocument[]>([]);
  const [indexedError, setIndexedError] = useState("");
  const [indexedLoading, setIndexedLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadSession, setUploadSession] = useState<UploadSession | undefined>();

  useEffect(() => {
    setKbResolved(false);
    setKb(undefined);
  }, [params.id]);

  const syncKb = useCallback(() => {
    if (!ready) return;
    const next = getById(params.id);
    setKb(next);
    setKbResolved(true);
  }, [getById, params.id, ready]);

  useEffect(() => {
    syncKb();
  }, [syncKb]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const data = await fetchChatLlms();
      if (cancelled) return;
      setChatLlms(data.llms);
      setSelectedLlm(data.default || data.llms[0]?.id || "ollama");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep upload progress alive across Documents / Graph / Chat tab switches
  useEffect(() => {
    const pull = () => {
      setUploadSession(getActiveUploadForKb(params.id));
      syncKb();
    };
    pull();
    return subscribeUploadSessions(pull);
  }, [params.id, syncKb]);

  // Recover docs stuck on "processing" after a remount with no live upload
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const current = getById(params.id);
      if (!current) return;
      if (getUploadSessionsForKb(params.id).some(
        (s) => s.status === "uploading" || s.status === "indexing",
      )) {
        return;
      }
      let changed = false;
      for (const doc of current.documents) {
        if (doc.status === "processing") {
          addDocument(current.id, {
            name: doc.name,
            sizeLabel: doc.sizeLabel,
            status: "error",
            error: "Upload interrupted — try again.",
          });
          changed = true;
        }
      }
      if (changed) syncKb();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [params.id, getById, addDocument, syncKb]);

  const uploading = Boolean(
    uploadSession &&
      (uploadSession.status === "uploading" ||
        uploadSession.status === "indexing"),
  );
  const progress = uploadSession?.progress ?? null;
  const progressFile = uploadSession?.fileName ?? "";

  useEffect(() => {
    if (!uploadSession) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(
        Math.floor((Date.now() - uploadSession.startedAt) / 1000),
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [uploadSession?.id, uploadSession?.startedAt]);

  const loadGraph = useCallback(async () => {
    if (!kb) return;
    setGraphLoading(true);
    setGraphError("");
    try {
      const data = await fetchGraph(toolToApi(kb.tool), {
        kbId: kb.id,
        graph: kb.graphName,
      });
      setGraph(data);
    } catch (err) {
      setGraphError(err instanceof Error ? err.message : "Failed to load graph");
      setGraph(null);
    } finally {
      setGraphLoading(false);
    }
  }, [kb]);

  const loadIndexed = useCallback(async () => {
    if (!kb || (kb.tool !== "falkordb" && kb.tool !== "neo4j")) {
      setIndexedDocs([]);
      return;
    }
    setIndexedLoading(true);
    setIndexedError("");
    try {
      const data = await fetchIndexedDocuments({
        kbId: kb.id,
        graph: kb.graphName,
      });
      setIndexedDocs(data.documents);
    } catch (err) {
      setIndexedError(
        err instanceof Error ? err.message : "Failed to load indexed documents",
      );
      setIndexedDocs([]);
    } finally {
      setIndexedLoading(false);
    }
  }, [kb]);

  const indexedRows = useMemo(
    () => buildIndexedRows(indexedDocs, kb?.documents ?? [], uploadSession),
    [indexedDocs, kb?.documents, uploadSession],
  );

  useEffect(() => {
    if (tab === "graph" && kb) {
      void loadGraph();
    }
  }, [tab, kb?.id, kb?.tool, loadGraph]);

  useEffect(() => {
    if (tab === "indexed" && kb) {
      void loadIndexed();
    }
  }, [tab, kb?.id, kb?.tool, loadIndexed]);

  // Refresh graph + indexed table when an upload for this KB finishes or fails
  useEffect(() => {
    const sessions = getUploadSessionsForKb(params.id);
    const finished = sessions.find(
      (s) => s.status === "done" || s.status === "error" || s.status === "cancelled",
    );
    if (
      finished &&
      kb &&
      (kb.tool === "falkordb" || kb.tool === "neo4j")
    ) {
      if (finished.status === "done") void loadGraph();
      void loadIndexed();
    }
  }, [uploadSession?.status, params.id, kb?.tool, loadGraph, loadIndexed]);

  const tabs = useMemo(
    () =>
      [
        { id: "documents" as const, label: "Documents", icon: FileUp },
        { id: "indexed" as const, label: "Indexed", icon: Table2 },
        { id: "graph" as const, label: "Graph", icon: Network },
        { id: "chat" as const, label: "Chat", icon: MessageSquare },
      ] as const,
    [],
  );

  if (!ready || !kbResolved) {
    return (
      <div className="page-enter mx-auto max-w-xl">
        <NeuCard inset>
          <LoadingBlock label="Loading knowledge base…" />
        </NeuCard>
      </div>
    );
  }

  if (!kb) {
    return (
      <div className="page-enter mx-auto max-w-xl">
        <NeuCard inset className="text-center">
          <h1 className="font-display text-2xl font-semibold">Not found</h1>
          <p className="mt-2 text-sm text-[var(--neu-muted)]">
            This knowledge base is not in your library yet.
          </p>
          <Link href="/library" className="mt-5 inline-block">
            <NeuButton variant="accent">Back to library</NeuButton>
          </Link>
        </NeuCard>
      </div>
    );
  }

  const stopUpload = () => {
    abortKbUploads(kb.id);
  };

  const onUpload = async (files: FileList | null) => {
    if (!files?.length || uploading) return;
    setUploadError("");

    try {
      if (kb.tool !== "falkordb" && kb.tool !== "neo4j") {
        for (const file of Array.from(files)) {
          const sizeLabel =
            file.size > 1024 * 1024
              ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
              : `${Math.max(1, Math.round(file.size / 1024))} KB`;
          addDocument(kb.id, {
            name: file.name,
            sizeLabel,
            status: "ready",
          });
        }
        syncKb();
        return;
      }

      await startKbUploads({
        kbId: kb.id,
        graph: kb.graphName,
        chunking: kb.chunking,
        tool: kb.tool,
        files: Array.from(files),
        updateDocument: (id, file) => {
          addDocument(id, file);
          // Keep local view in sync even when user is on Graph/Chat
          setKb(getById(id));
        },
      });
      syncKb();
      void loadGraph();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
      refresh();
      syncKb();
    }
  };

  const onDeleteKnowledge = async () => {
    if (deleting || !kb) return;
    const ok = window.confirm(
      `Delete “${kb.name}” from the library and wipe its ${TOOL_LABELS[kb.tool]} store? This cannot be undone.`,
    );
    if (!ok) return;

    setDeleting(true);
    setUploadError("");
    try {
      if (uploading) stopUpload();
      await deleteBackendGraph(toolToApi(kb.tool), {
        clearFiles: true,
        kbId: kb.id,
        graph: kb.graphName,
      });
      deleteKnowledge(kb.id);
      router.push("/library");
    } catch (err) {
      // Allow removing the library entry even if Chroma/Neo4j is offline
      deleteKnowledge(kb.id);
      router.push("/library");
    } finally {
      setDeleting(false);
    }
  };

  const sendChat = async () => {
    if (!draft.trim() || chatBusy) return;
    const question = draft.trim();
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: question,
      timestamp: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsg]);
    setDraft("");
    setChatBusy(true);

    try {
      if (kb.documents.length === 0) {
        throw new Error("Upload at least one document first.");
      }
      if (kb.tool !== "falkordb" && kb.tool !== "neo4j") {
        throw new Error(
          `${TOOL_LABELS[kb.tool]} chat is not wired yet — use FalkorDB or Neo4j (Graphiti).`,
        );
      }
      const llm =
        chatLlms.find((item) => item.id === selectedLlm) ?? chatLlms[0];
      const answer = await chatWithGraph(question, {
        kbId: kb.id,
        graph: kb.graphName,
        tool: toolToApi(kb.tool),
        llm: llm?.provider || selectedLlm,
        model: llm?.model,
      });
      setMessages((m) => [
        ...m,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: answer || "(empty response from graph)",
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((m) => [
        ...m,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: err instanceof Error ? err.message : "Chat failed",
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <div className="page-enter mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4 px-1">
        <div className="min-w-0 flex-1">
          <Link
            href="/library"
            className="text-sm font-medium text-[var(--neu-accent)] hover:underline"
          >
            ← Library
          </Link>
          <h1 className="mt-2 break-words font-display text-2xl font-semibold sm:text-4xl">
            {kb.name}
          </h1>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge>{TOOL_LABELS[kb.tool]}</Badge>
            <Badge tone="muted">{TYPE_LABELS[kb.type]}</Badge>
            <Badge tone="muted">{CHUNKING_LABELS[kb.chunking]}</Badge>
          </div>
        </div>
        <NeuButton
          type="button"
          variant="ghost"
          disabled={deleting}
          onClick={() => void onDeleteKnowledge()}
          className="shrink-0 text-[var(--neu-danger)]"
        >
          {deleting ? (
            <LoadingSpinner size="sm" label="Deleting" />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
          {deleting ? "Deleting…" : "Delete"}
        </NeuButton>
      </header>

      <div className="neu-raised p-2">
        <div className="scroll-x sm:flex-wrap sm:overflow-visible" role="tablist">
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`neu-pill inline-flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm transition-all touch-manipulation ${
                  active
                    ? "neu-accent"
                    : "text-[var(--neu-muted)] hover:text-[var(--neu-text)]"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {progress || uploading ? (
        <div className="neu-raised-sm flex flex-col gap-3 rounded-[18px] px-4 py-4">
          <div className="flex items-start gap-3">
            {uploading ? (
              <LoadingSpinner
                size="md"
                label="Uploading"
                className="mt-1 shrink-0"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <ProgressBar
                percent={progress?.percent ?? 0}
                label={
                  progress?.phase === "upload"
                    ? "Uploading"
                    : progress?.phase === "indexing"
                      ? "Extracting & indexing graph"
                      : progress?.phase === "done"
                        ? "Done"
                        : "Working"
                }
                detail={
                  progressFile
                    ? `${progressFile} · ${progress?.percent ?? 0}% · elapsed ${formatElapsed(elapsedSec)}${
                        progress?.phase === "indexing"
                          ? " · large books can take several minutes"
                          : ""
                      }`
                    : `Elapsed ${formatElapsed(elapsedSec)}`
                }
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-[var(--neu-muted)]">
              Upload keeps running if you switch to Indexed, Graph, or Chat.
            </p>
            {uploading ? (
              <NeuButton
                type="button"
                variant="ghost"
                onClick={stopUpload}
                className="text-[var(--neu-danger)]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop upload
              </NeuButton>
            ) : null}
          </div>
          {uploadSession?.error ? (
            <p className="text-sm text-[var(--neu-danger)]">{uploadSession.error}</p>
          ) : null}
        </div>
      ) : null}

      {tab === "documents" ? (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
          <NeuCard className="flex flex-col gap-4">
            <h2 className="font-display text-xl font-semibold">Add documents</h2>
            <p className="text-sm text-[var(--neu-muted)]">
              {kb.tool === "falkordb"
                ? "PDF, TXT, EPUB, DJVU — scanned PDFs use local Dots.OCR, then Graphiti → FalkorDB."
                : kb.tool === "neo4j"
                  ? "PDF, TXT, EPUB, DJVU — scanned PDFs use local Dots.OCR, then Graphiti → Neo4j."
                  : "PDF, TXT, EPUB, DJVU — stored locally. Vector indexing into Chroma is not wired yet."}
            </p>
            <label
              className={`neu-inset flex min-h-40 cursor-pointer flex-col items-center justify-center gap-3 rounded-[22px] px-4 py-8 text-center transition-colors sm:min-h-48 sm:px-6 sm:py-10 ${
                uploading
                  ? "pointer-events-none"
                  : "hover:bg-[var(--neu-accent-soft)]/30"
              }`}
            >
              <div className="neu-raised-sm flex h-14 w-14 items-center justify-center rounded-full text-[var(--neu-accent)]">
                <FileUp className="h-6 w-6" />
              </div>
              <span className="font-medium">
                {uploading
                  ? progress?.phase === "upload"
                    ? "Uploading…"
                    : kb.tool === "falkordb" || kb.tool === "neo4j"
                      ? "Indexing with Graphiti…"
                      : "Processing…"
                  : "Drop PDF, TXT, EPUB, or DJVU"}
              </span>
              <span className="text-xs text-[var(--neu-muted)]">
                {kb.tool === "falkordb"
                  ? "Docs → extract/OCR → Graphiti → FalkorDB"
                  : kb.tool === "neo4j"
                    ? "Docs → extract/OCR → Graphiti → Neo4j"
                    : "Docs → local store · Vector (Chroma)"}
              </span>
              <input
                type="file"
                accept=".pdf,.txt,.epub,.djvu,.djv"
                multiple
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  void onUpload(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>

            {uploadError ? (
              <p className="text-sm text-[var(--neu-danger)]">{uploadError}</p>
            ) : null}

            <ul className="space-y-3">
              {kb.documents.length === 0 ? (
                <li className="text-sm text-[var(--neu-muted)]">No documents yet.</li>
              ) : (
                kb.documents.map((doc) => {
                  const isActive =
                    uploading &&
                    progressFile === doc.name &&
                    doc.status === "processing";
                  return (
                    <li
                      key={doc.id}
                      className="neu-raised-sm flex flex-col gap-2 rounded-[16px] px-4 py-3"
                    >
                      <div className="flex items-start justify-between gap-3 sm:items-center">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{doc.name}</p>
                          <p className="text-xs text-[var(--neu-muted)]">
                            {doc.sizeLabel}
                            {isActive ? ` · ${formatElapsed(elapsedSec)}` : ""}
                          </p>
                        </div>
                        <Badge
                          tone={
                            doc.status === "error"
                              ? "danger"
                              : doc.status === "cancelled"
                                ? "warn"
                                : isActive
                                  ? "accent"
                                  : "muted"
                          }
                        >
                          {isActive ? `${progress?.percent ?? 0}%` : doc.status}
                        </Badge>
                      </div>
                      {doc.status === "error" && doc.error ? (
                        <p className="text-xs text-[var(--neu-danger)]">
                          {doc.error}
                        </p>
                      ) : null}
                      {isActive && progress ? (
                        <ProgressBar percent={progress.percent} label="Progress" />
                      ) : null}
                    </li>
                  );
                })
              )}
            </ul>
          </NeuCard>

          <NeuCard className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-[var(--neu-warn)]" />
              <h2 className="font-display text-xl font-semibold">Maybe same</h2>
            </div>
            <p className="text-sm text-[var(--neu-muted)]">
              Possible duplicates or same entities under different names are labeled for review.
            </p>
            {kb.maybeSame.length === 0 ? (
              <div className="neu-inset-sm rounded-[16px] px-4 py-6 text-sm text-[var(--neu-muted)]">
                No candidates yet.
              </div>
            ) : (
              <ul className="space-y-3">
                {kb.maybeSame.map((pair) => (
                  <li key={pair.id} className="neu-inset-sm rounded-[16px] px-4 py-3">
                    <Badge tone="warn">maybe same</Badge>
                    <p className="mt-2 break-words text-sm">
                      <span className="font-medium">{pair.left}</span>
                      <span className="text-[var(--neu-muted)]"> ↔ </span>
                      <span className="font-medium">{pair.right}</span>
                    </p>
                    <p className="mt-1 text-xs text-[var(--neu-muted)]">
                      Confidence {(pair.confidence * 100).toFixed(0)}%
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </NeuCard>
        </div>
      ) : null}

      {tab === "indexed" ? (
        <NeuCard className="overflow-hidden">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold">
                Indexed in knowledge graph
              </h2>
              <p className="mt-1 text-sm text-[var(--neu-muted)]">
                {kb.tool === "falkordb" || kb.tool === "neo4j"
                  ? `Documents indexed into this ${TOOL_LABELS[kb.tool]} graph — status and errors included.`
                  : "Indexed document table is available for FalkorDB and Neo4j knowledge bases."}
              </p>
            </div>
            {kb.tool === "falkordb" || kb.tool === "neo4j" ? (
              <NeuButton
                variant="ghost"
                type="button"
                onClick={() => void loadIndexed()}
                disabled={indexedLoading}
              >
                {indexedLoading ? (
                  <>
                    <LoadingSpinner size="sm" label="Refreshing" />
                    Loading…
                  </>
                ) : (
                  "Refresh"
                )}
              </NeuButton>
            ) : null}
          </div>

          {kb.tool !== "falkordb" && kb.tool !== "neo4j" ? (
            <div className="neu-inset rounded-[22px] px-4 py-8 text-center text-sm text-[var(--neu-muted)]">
              Switch to a FalkorDB or Neo4j knowledge base to see the indexed documents table.
            </div>
          ) : indexedError ? (
            <p className="text-sm text-[var(--neu-danger)]">{indexedError}</p>
          ) : indexedLoading && indexedRows.length === 0 ? (
            <LoadingBlock label="Loading indexed documents…" />
          ) : indexedRows.length === 0 ? (
            <div className="neu-inset rounded-[22px] px-4 py-8 text-center text-sm text-[var(--neu-muted)]">
              No documents indexed yet. Upload a PDF on the Documents tab.
            </div>
          ) : (
            <div className="neu-inset overflow-x-auto rounded-[22px]">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--neu-border)] text-[var(--neu-muted)]">
                    <th className="px-4 py-3 font-medium">Document</th>
                    <th className="px-4 py-3 font-medium">Size</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Error</th>
                    <th className="px-4 py-3 font-medium">Date &amp; time</th>
                    <th className="hidden px-4 py-3 font-medium sm:table-cell">
                      Chunks
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {indexedRows.map((doc) => (
                    <tr
                      key={normalizeDocKey(doc.name)}
                      className="border-b border-[var(--neu-border)]/60 last:border-0"
                    >
                      <td className="max-w-[180px] truncate px-4 py-3 font-medium sm:max-w-none">
                        {doc.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[var(--neu-muted)]">
                        {doc.size_label}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge tone={statusBadgeTone(doc.status)}>
                          {formatIndexedStatus(doc.status)}
                          {uploadSession?.fileName === doc.name &&
                          (doc.status === "uploading" ||
                            doc.status === "indexing")
                            ? ` ${uploadSession.progress.percent}%`
                            : ""}
                        </Badge>
                      </td>
                      <td className="max-w-[240px] px-4 py-3 text-[var(--neu-danger)]">
                        {doc.status === "error" || doc.error
                          ? doc.error || "Upload failed"
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[var(--neu-muted)]">
                        {formatIndexedAt(doc.indexed_at)}
                      </td>
                      <td className="hidden px-4 py-3 text-[var(--neu-muted)] sm:table-cell">
                        {doc.chunk_count != null ? doc.chunk_count : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </NeuCard>
      ) : null}

      {tab === "graph" ? (
        <NeuCard className="overflow-hidden !p-3 sm:!p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold sm:text-xl">
                Knowledge graph
              </h2>
              <p className="mt-0.5 text-xs text-[var(--neu-muted)] sm:text-sm">
                {graphLoading
                  ? `Loading from ${TOOL_LABELS[kb.tool]}…`
                  : graph
                    ? `${graph.node_count} nodes · ${graph.edge_count} edges${
                        kb.tool === "falkordb" || kb.tool === "neo4j"
                          ? ` · ${graph.graph}`
                          : ""
                      }`
                    : `Live view from ${TOOL_LABELS[kb.tool]}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Badge>{TOOL_LABELS[kb.tool]}</Badge>
              <NeuButton
                variant="ghost"
                type="button"
                className="!min-h-9 !px-3 text-sm"
                onClick={() => void loadGraph()}
                disabled={graphLoading}
              >
                {graphLoading ? (
                  <>
                    <LoadingSpinner size="sm" label="Refreshing graph" />
                    Loading…
                  </>
                ) : (
                  "Refresh"
                )}
              </NeuButton>
              {graph?.ui && kb.tool !== "vector" ? (
                <a href={graph.ui} target="_blank" rel="noreferrer">
                  <NeuButton
                    variant="raised"
                    type="button"
                    className="!min-h-9 gap-1.5 !px-3 text-sm"
                  >
                    {graph.ui_label ||
                      (kb.tool === "neo4j" ? "Neo4j Browser" : "Falkor UI")}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </NeuButton>
                </a>
              ) : null}
            </div>
          </div>

          {graphError ? (
            <p className="mb-3 text-sm text-[var(--neu-danger)]">{graphError}</p>
          ) : null}

          <GraphCanvas snapshot={graph} loading={graphLoading} tool={kb.tool} />
        </NeuCard>
      ) : null}

      {tab === "chat" ? (
        <NeuCard className="flex min-h-[360px] flex-col !p-3 sm:min-h-[420px] sm:!p-5">
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-semibold">
              Ask this knowledge
            </h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-2">
              <p className="min-w-0 text-sm text-[var(--neu-muted)]">
                {kb.tool === "falkordb" || kb.tool === "neo4j"
                  ? "Graphiti hybrid search + your LLM answer from this knowledge graph."
                  : "Vector chat is not wired yet — use FalkorDB or Neo4j (Graphiti)."}
              </p>
              <NeuSelect
                compact
                inlineLabel
                singleLine
                label="Chat LLM"
                className="shrink-0"
                value={selectedLlm}
                options={(chatLlms.length
                  ? chatLlms.map((item) => ({
                      value: item.id,
                      label: item.label,
                      description: item.description || item.model,
                    }))
                  : [
                      {
                        value: "ollama",
                        label: "Llama (Ollama)",
                        description: "Local",
                      },
                      {
                        value: "gemini",
                        label: "Gemini",
                        description: "Cloud",
                      },
                    ])}
                onChange={(id) => setSelectedLlm(id)}
              />
            </div>
          </div>

          <div className="neu-inset mt-4 flex max-h-[45dvh] min-h-[200px] flex-1 flex-col gap-3 overflow-y-auto rounded-[22px] p-3 sm:max-h-none sm:p-4">
            {messages.length === 0 && !chatBusy ? (
              <p className="m-auto text-sm text-[var(--neu-muted)]">
                Ask a question about your uploaded documents.
              </p>
            ) : (
              <>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`max-w-[92%] break-words rounded-[18px] px-3 py-2.5 text-sm sm:max-w-[85%] sm:px-4 sm:py-3 ${
                      msg.role === "user" ? "ml-auto neu-accent" : "neu-raised-sm"
                    }`}
                  >
                    {msg.content}
                  </div>
                ))}
                {chatBusy ? (
                  <TypingDots
                    label={`Thinking (${
                      chatLlms.find((l) => l.id === selectedLlm)?.label ||
                      selectedLlm
                    })`}
                  />
                ) : null}
              </>
            )}
          </div>

          <div className="mt-4 flex items-stretch gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendChat();
                }
              }}
              placeholder={
                chatBusy ? "Waiting for answer…" : "Ask this knowledge base…"
              }
              disabled={chatBusy}
              className="neu-inset neu-pill min-h-11 min-w-0 flex-1 border-0 bg-transparent px-4 py-3 text-base outline-none placeholder:text-[var(--neu-muted)]/70 sm:px-5"
            />
            <NeuButton
              variant="accent"
              type="button"
              onClick={() => void sendChat()}
              disabled={chatBusy || !draft.trim()}
              aria-label={chatBusy ? "Sending" : "Send"}
              className="w-11 shrink-0 !rounded-full !px-0"
            >
              {chatBusy ? (
                <LoadingSpinner size="sm" label="Sending" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </NeuButton>
          </div>
        </NeuCard>
      ) : null}
    </div>
  );
}

function GraphCanvas({
  snapshot,
  loading,
  tool,
}: {
  snapshot: GraphSnapshot | null;
  loading: boolean;
  tool: KnowledgeBase["tool"];
}) {
  if (loading) {
    return (
      <LoadingBlock
        className="min-h-[280px]"
        label="Loading graph…"
      />
    );
  }

  if (tool === "vector") {
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 px-4 text-center">
        <p className="text-sm font-medium text-[var(--neu-text)]">
          No graph view for Vector Database
        </p>
        <p className="max-w-md text-xs text-[var(--neu-muted)] sm:text-sm">
          {snapshot?.message ||
            "Chroma stores embeddings, not nodes and edges. Use FalkorDB or Neo4j for a knowledge graph."}
        </p>
      </div>
    );
  }

  if (!snapshot || snapshot.node_count === 0 || (snapshot.nodes?.length ?? 0) === 0) {
    const storeName = tool === "neo4j" ? "Neo4j" : "FalkorDB";
    const uiHint =
      tool === "neo4j"
        ? "Open Neo4j Browser to inspect the database."
        : "Open the FalkorDB UI to inspect the graph.";
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 px-4 text-center">
        <p className="text-sm font-medium text-[var(--neu-text)]">
          Graph is empty in {storeName}
        </p>
        <p className="max-w-md text-xs text-[var(--neu-muted)] sm:text-sm">
          {tool === "neo4j"
            ? "Upload a PDF on the Documents tab. Graphiti will extract entities into Neo4j. Start Neo4j with docker compose up -d neo4j. "
            : "Upload a PDF on the Documents tab. Indexing needs a working LLM (and Ollama embed model nomic-embed-text). "}
          {uiHint}
        </p>
      </div>
    );
  }

  return <InteractiveGraphCanvas snapshot={snapshot} />;
}
