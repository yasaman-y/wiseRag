"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileUp,
  MessageSquare,
  Network,
  Send,
  AlertTriangle,
  ExternalLink,
  Square,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { ProgressBar } from "@/components/ui/ProgressBar";
import {
  chatWithGraph,
  deleteBackendGraph,
  fetchGraph,
  uploadPdf,
  type GraphSnapshot,
  type RagToolApi,
  type UploadProgress,
} from "@/lib/api";
import { useKnowledgeStore } from "@/lib/store";
import {
  CHUNKING_LABELS,
  TOOL_LABELS,
  TYPE_LABELS,
  type ChatMessage,
  type KnowledgeBase,
} from "@/lib/types";

type Tab = "documents" | "graph" | "chat";

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

function toolToApi(tool: KnowledgeBase["tool"]): RagToolApi {
  if (tool === "neo4j") return "neo4j";
  if (tool === "vector") return "vector";
  return "falkordb";
}

export default function KnowledgeWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { getById, addDocument, deleteKnowledge, refresh } = useKnowledgeStore();
  const [kb, setKb] = useState<KnowledgeBase | undefined>();
  const [tab, setTab] = useState<Tab>("documents");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [progressFile, setProgressFile] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [chatBusy, setChatBusy] = useState(false);
  const [graph, setGraph] = useState<GraphSnapshot | null>(null);
  const [graphError, setGraphError] = useState("");
  const [graphLoading, setGraphLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const uploadAbortRef = useRef<(() => void) | null>(null);
  const activeUploadNameRef = useRef("");

  useEffect(() => {
    setKb(getById(params.id));
  }, [getById, params.id]);

  useEffect(() => {
    if (!uploading) return;
    setElapsedSec(0);
    const started = Date.now();
    const tick = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(tick);
  }, [uploading]);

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

  useEffect(() => {
    if (tab === "graph" && kb) {
      void loadGraph();
    }
  }, [tab, kb?.id, kb?.tool, loadGraph]);

  const tabs = useMemo(
    () =>
      [
        { id: "documents" as const, label: "Documents", icon: FileUp },
        { id: "graph" as const, label: "Graph", icon: Network },
        { id: "chat" as const, label: "Chat", icon: MessageSquare },
      ] as const,
    [],
  );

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
    uploadAbortRef.current?.();
  };

  const onUpload = async (files: FileList | null) => {
    if (!files?.length || uploading) return;
    setUploadError("");
    setUploading(true);
    setProgress({ percent: 0, phase: "upload" });

    try {
      for (const file of Array.from(files)) {
        const sizeLabel =
          file.size > 1024 * 1024
            ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
            : `${Math.max(1, Math.round(file.size / 1024))} KB`;

        setProgressFile(file.name);
        activeUploadNameRef.current = file.name;
        setProgress({ percent: 0, phase: "upload" });

        const processing = addDocument(kb.id, {
          name: file.name,
          sizeLabel,
          status: "processing",
        });
        if (processing) setKb(processing);

        if (kb.tool === "falkordb") {
          if (!file.name.toLowerCase().endsWith(".pdf")) {
            throw new Error("FalkorDB upload currently supports PDF only.");
          }
          const handle = uploadPdf(file, {
            kbId: kb.id,
            graph: kb.graphName,
            chunking: kb.chunking,
            onProgress: setProgress,
          });
          uploadAbortRef.current = handle.abort;
          try {
            await handle.promise;
          } catch (err) {
            const aborted =
              err instanceof DOMException && err.name === "AbortError";
            if (aborted) {
              const cancelled = addDocument(kb.id, {
                name: file.name,
                sizeLabel,
                status: "cancelled",
              });
              if (cancelled) setKb(cancelled);
              setUploadError("Upload stopped.");
              break;
            }
            const failed = addDocument(kb.id, {
              name: file.name,
              sizeLabel,
              status: "error",
            });
            if (failed) setKb(failed);
            throw err;
          } finally {
            uploadAbortRef.current = null;
          }
          const ready = addDocument(kb.id, {
            name: file.name,
            sizeLabel,
            status: "ready",
          });
          if (ready) setKb(ready);
          setUploadError("");
          void loadGraph();
        } else {
          setProgress({ percent: 100, phase: "done" });
          const ready = addDocument(kb.id, {
            name: file.name,
            sizeLabel,
            status: "ready",
          });
          if (ready) setKb(ready);
        }
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
      refresh();
      setKb(getById(kb.id));
    } finally {
      uploadAbortRef.current = null;
      activeUploadNameRef.current = "";
      setUploading(false);
      setTimeout(() => {
        setProgress(null);
        setProgressFile("");
      }, 1200);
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
      if (kb.tool !== "falkordb") {
        throw new Error(
          `${TOOL_LABELS[kb.tool]} chat is not wired yet — use FalkorDB for live answers.`,
        );
      }
      const answer = await chatWithGraph(question, {
        kbId: kb.id,
        graph: kb.graphName,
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
          <Trash2 className="h-4 w-4" />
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

      {tab === "documents" ? (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
          <NeuCard className="flex flex-col gap-4">
            <h2 className="font-display text-xl font-semibold">Add documents</h2>
            <p className="text-sm text-[var(--neu-muted)]">
              {kb.tool === "falkordb"
                ? "PDFs are sent to the API and indexed into FalkorDB (incremental merge)."
                : kb.tool === "neo4j"
                  ? "Documents are stored locally for now. Neo4j graph indexing is not wired yet — the Graph tab reads Neo4j directly."
                  : "Documents are stored locally for now. Vector indexing into Chroma is not wired yet."}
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
                    ? "Uploading PDF…"
                    : kb.tool === "falkordb"
                      ? "Indexing into FalkorDB…"
                      : "Processing…"
                  : "Drop PDFs or browse"}
              </span>
              <span className="text-xs text-[var(--neu-muted)]">
                {kb.tool === "falkordb"
                  ? "PDF → FastAPI → FalkorDB graph"
                  : kb.tool === "neo4j"
                    ? "PDF → local store · Graph reads Neo4j"
                    : "PDF → local store · Vector (Chroma)"}
              </span>
              <input
                type="file"
                accept=".pdf"
                multiple
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  void onUpload(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>

            {progress ? (
              <div className="neu-raised-sm flex flex-col gap-3 rounded-[18px] px-4 py-4">
                <ProgressBar
                  percent={progress.percent}
                  label={
                    progress.phase === "upload"
                      ? "Uploading"
                      : progress.phase === "indexing"
                        ? "Extracting & indexing graph"
                        : "Done"
                  }
                  detail={
                    progressFile
                      ? `${progressFile} · elapsed ${formatElapsed(elapsedSec)}${
                          progress.phase === "indexing"
                            ? " · large books can take several minutes"
                            : ""
                        }`
                      : `Elapsed ${formatElapsed(elapsedSec)}`
                  }
                />
                {uploading ? (
                  <NeuButton
                    type="button"
                    variant="ghost"
                    onClick={stopUpload}
                    className="self-start text-[var(--neu-danger)]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop upload
                  </NeuButton>
                ) : null}
              </div>
            ) : null}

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
                        <Badge tone={isActive ? "accent" : "muted"}>
                          {isActive ? `${progress?.percent ?? 0}%` : doc.status}
                        </Badge>
                      </div>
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

      {tab === "graph" ? (
        <NeuCard className="overflow-hidden">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold">Knowledge graph</h2>
              <p className="mt-1 text-sm text-[var(--neu-muted)]">
                {graphLoading
                  ? `Loading from ${TOOL_LABELS[kb.tool]}…`
                  : graph
                    ? `${graph.node_count} nodes · ${graph.edge_count} edges${
                        kb.tool === "falkordb" ? ` in “${graph.graph}”` : ""
                      }`
                    : `Live view from ${TOOL_LABELS[kb.tool]}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{TOOL_LABELS[kb.tool]}</Badge>
              <NeuButton variant="ghost" type="button" onClick={() => void loadGraph()}>
                Refresh
              </NeuButton>
              {graph?.ui && kb.tool !== "vector" ? (
                <a href={graph.ui} target="_blank" rel="noreferrer">
                  <NeuButton variant="raised" type="button" className="gap-1.5 text-sm">
                    {graph.ui_label ||
                      (kb.tool === "neo4j" ? "Open Neo4j Browser" : "Open Falkor UI")}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </NeuButton>
                </a>
              ) : null}
            </div>
          </div>

          {graphError ? (
            <p className="mb-3 text-sm text-[var(--neu-danger)]">{graphError}</p>
          ) : null}

          <div className="neu-inset relative min-h-[240px] overflow-hidden rounded-[22px] p-3 sm:min-h-[320px] sm:p-6">
            <GraphCanvas snapshot={graph} loading={graphLoading} tool={kb.tool} />
          </div>
        </NeuCard>
      ) : null}

      {tab === "chat" ? (
        <NeuCard className="flex min-h-[360px] flex-col sm:min-h-[420px]">
          <h2 className="font-display text-xl font-semibold">Ask this knowledge</h2>
          <p className="mt-1 text-sm text-[var(--neu-muted)]">
            {kb.tool === "falkordb"
              ? "Answers come from FalkorDB GraphRAG after documents are indexed."
              : kb.tool === "neo4j"
                ? "Neo4j chat is not wired yet — use FalkorDB for live answers, or inspect the graph in Neo4j Browser."
                : "Vector chat is not wired yet — use FalkorDB for live answers."}
          </p>

          <div className="neu-inset mt-4 flex max-h-[45dvh] min-h-[200px] flex-1 flex-col gap-3 overflow-y-auto rounded-[22px] p-3 sm:max-h-none sm:p-4">
            {messages.length === 0 ? (
              <p className="m-auto text-sm text-[var(--neu-muted)]">
                Ask a question about your uploaded documents.
              </p>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`max-w-[92%] break-words rounded-[18px] px-3 py-2.5 text-sm sm:max-w-[85%] sm:px-4 sm:py-3 ${
                    msg.role === "user" ? "ml-auto neu-accent" : "neu-raised-sm"
                  }`}
                >
                  {msg.content}
                </div>
              ))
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
              placeholder="Ask this knowledge base…"
              disabled={chatBusy}
              className="neu-inset neu-pill min-h-11 min-w-0 flex-1 border-0 bg-transparent px-4 py-3 text-base outline-none placeholder:text-[var(--neu-muted)]/70 sm:px-5"
            />
            <NeuButton
              variant="accent"
              type="button"
              onClick={() => void sendChat()}
              disabled={chatBusy}
              aria-label="Send"
              className="w-11 shrink-0 !rounded-full !px-0"
            >
              <Send className="h-4 w-4" />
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
      <p className="flex min-h-[220px] items-center justify-center text-sm text-[var(--neu-muted)]">
        Loading graph…
      </p>
    );
  }

  const nodes = snapshot?.nodes ?? [];
  const edges = snapshot?.edges ?? [];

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

  if (!snapshot || snapshot.node_count === 0 || nodes.length === 0) {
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
            ? "Neo4j indexing is not wired yet — the canvas reads whatever is already in Neo4j. Start Neo4j with docker compose up -d neo4j."
            : "Upload a PDF on the Documents tab. Indexing needs a working LLM. "}
          {uiHint}
        </p>
      </div>
    );
  }

  const width = 520;
  const height = 300;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.34;
  const positions = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, i) => {
    const angle = (i / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2;
    positions.set(n.id, {
      x: cx + Math.cos(angle) * (i === 0 ? 0 : radius),
      y: cy + Math.sin(angle) * (i === 0 ? 0 : radius),
    });
  });

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full">
        {edges.map((e, i) => {
          const a = positions.get(e.source);
          const b = positions.get(e.target);
          if (!a || !b) return null;
          return (
            <line
              key={`${e.source}-${e.target}-${i}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#5b91c9"
              strokeOpacity="0.35"
              strokeWidth="2"
            />
          );
        })}
        {nodes.map((n) => {
          const p = positions.get(n.id)!;
          const title = n.name || n.label;
          return (
            <g key={n.id}>
              <circle
                cx={p.x}
                cy={p.y}
                r={22}
                fill="#e8ecf1"
                stroke="#5b91c9"
                strokeWidth="2"
              />
              <text
                x={p.x}
                y={p.y + 4}
                textAnchor="middle"
                fontSize="9"
                fill="#3d4654"
              >
                {title.length > 14 ? `${title.slice(0, 12)}…` : title}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1 text-center text-[11px] text-[var(--neu-muted)]">
        Showing {nodes.length} of {snapshot.node_count} nodes
      </p>
    </div>
  );
}
