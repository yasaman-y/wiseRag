"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  FileUp,
  MessageSquare,
  Network,
  Send,
  AlertTriangle,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { useKnowledgeStore } from "@/lib/store";
import {
  CHUNKING_LABELS,
  TOOL_LABELS,
  TYPE_LABELS,
  type ChatMessage,
  type KnowledgeBase,
} from "@/lib/types";

type Tab = "documents" | "graph" | "chat";

export default function KnowledgeWorkspacePage() {
  const params = useParams<{ id: string }>();
  const { getById, addDocument, refresh } = useKnowledgeStore();
  const [kb, setKb] = useState<KnowledgeBase | undefined>();
  const [tab, setTab] = useState<Tab>("documents");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setKb(getById(params.id));
  }, [getById, params.id]);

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

  const onUpload = (files: FileList | null) => {
    if (!files?.length) return;
    Array.from(files).forEach((file) => {
      const sizeLabel =
        file.size > 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`;
      const updated = addDocument(kb.id, { name: file.name, sizeLabel });
      if (updated) setKb(updated);
    });
    refresh();
  };

  const sendChat = () => {
    if (!draft.trim()) return;
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: draft.trim(),
      timestamp: new Date().toISOString(),
    };
    const reply: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      content:
        kb.documents.length === 0
          ? "Upload at least one document first — then I can answer from this knowledge base."
          : `Design preview: I would search “${kb.name}” via ${TOOL_LABELS[kb.tool]} using ${CHUNKING_LABELS[kb.chunking].toLowerCase()}, then answer from retrieved chunks. Backend wiring comes next.`,
      timestamp: new Date().toISOString(),
    };
    setMessages((m) => [...m, userMsg, reply]);
    setDraft("");
  };

  return (
    <div className="page-enter mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4 px-1">
        <div className="min-w-0 w-full">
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
              New files merge into the existing graph — processing is incremental, not from scratch.
            </p>
            <label className="neu-inset flex min-h-40 cursor-pointer flex-col items-center justify-center gap-3 rounded-[22px] px-4 py-8 text-center transition-colors hover:bg-[var(--neu-accent-soft)]/30 sm:min-h-48 sm:px-6 sm:py-12">
              <div className="neu-raised-sm flex h-14 w-14 items-center justify-center rounded-full text-[var(--neu-accent)]">
                <FileUp className="h-6 w-6" />
              </div>
              <span className="font-medium">Drop PDFs or browse</span>
              <span className="text-xs text-[var(--neu-muted)]">
                PDF, TXT, MD — design MVP stores metadata locally
              </span>
              <input
                type="file"
                accept=".pdf,.txt,.md,.docx"
                multiple
                className="sr-only"
                onChange={(e) => onUpload(e.target.files)}
              />
            </label>

            <ul className="space-y-3">
              {kb.documents.length === 0 ? (
                <li className="text-sm text-[var(--neu-muted)]">No documents yet.</li>
              ) : (
                kb.documents.map((doc) => (
                  <li
                    key={doc.id}
                    className="neu-raised-sm flex items-start justify-between gap-3 rounded-[16px] px-4 py-3 sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{doc.name}</p>
                      <p className="text-xs text-[var(--neu-muted)]">{doc.sizeLabel}</p>
                    </div>
                    <Badge tone="muted">{doc.status}</Badge>
                  </li>
                ))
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
                No candidates yet. Upload similar files to see the design preview.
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
                {kb.tool === "falkordb"
                  ? "FalkorDB: library / graph view will embed here after backend connect."
                  : kb.tool === "neo4j"
                    ? "Neo4j: Bloom / browser embed or custom graph canvas (next)."
                    : "Vector DB: chunk / cluster map preview (next)."}
              </p>
            </div>
            <Badge>{TOOL_LABELS[kb.tool]}</Badge>
          </div>

          <div className="neu-inset relative min-h-[240px] overflow-hidden rounded-[22px] p-3 sm:min-h-[320px] sm:p-6">
            <GraphMock tool={kb.tool} docCount={kb.documents.length} />
          </div>
        </NeuCard>
      ) : null}

      {tab === "chat" ? (
        <NeuCard className="flex min-h-[360px] flex-col sm:min-h-[420px]">
          <h2 className="font-display text-xl font-semibold">Ask this knowledge</h2>
          <p className="mt-1 text-sm text-[var(--neu-muted)]">
            Chat unlocks after documents are uploaded and indexed.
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
                    msg.role === "user"
                      ? "ml-auto neu-accent"
                      : "neu-raised-sm"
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
                  sendChat();
                }
              }}
              placeholder="Ask this knowledge base…"
              className="neu-inset neu-pill min-h-11 min-w-0 flex-1 border-0 bg-transparent px-4 py-3 text-base outline-none placeholder:text-[var(--neu-muted)]/70 sm:px-5"
            />
            <NeuButton
              variant="accent"
              type="button"
              onClick={sendChat}
              aria-label="Send"
              className="shrink-0 !rounded-full !px-0 w-11"
            >
              <Send className="h-4 w-4" />
            </NeuButton>
          </div>
        </NeuCard>
      ) : null}
    </div>
  );
}

function GraphMock({
  tool,
  docCount,
}: {
  tool: KnowledgeBase["tool"];
  docCount: number;
}) {
  const nodes =
    docCount === 0
      ? ["Empty"]
      : ["Entity A", "Entity B", "Concept", "Doc", "Relation"].slice(
          0,
          Math.min(5, 2 + docCount),
        );

  return (
    <div className="relative flex h-full min-h-[220px] items-center justify-center sm:min-h-[280px]">
      <div className="anim-pulse-soft absolute h-28 w-28 rounded-full bg-[var(--neu-accent)]/10 sm:h-40 sm:w-40" />
      <svg viewBox="0 0 360 240" className="relative h-auto w-full max-w-lg">
        <defs>
          <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#5b86c4" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#5b86c4" stopOpacity="0.1" />
          </linearGradient>
        </defs>
        {nodes.length > 1
          ? nodes.slice(1).map((_, i) => (
              <line
                key={`e-${i}`}
                x1="180"
                y1="120"
                x2={80 + i * 50}
                y2={60 + (i % 2) * 120}
                stroke="url(#edge)"
                strokeWidth="2"
              />
            ))
          : null}
        {nodes.map((label, i) => {
          const cx = i === 0 ? 180 : 80 + (i - 1) * 50;
          const cy = i === 0 ? 120 : 60 + ((i - 1) % 2) * 120;
          return (
            <g key={label + i} className="anim-float" style={{ animationDelay: `${i * 0.2}s` }}>
              <circle
                cx={cx}
                cy={cy}
                r={i === 0 ? 28 : 20}
                fill="#eef0f4"
                stroke="#5b86c4"
                strokeWidth="2"
                style={{ filter: "drop-shadow(4px 4px 8px #d1d9e6)" }}
              />
              <text
                x={cx}
                y={cy + 4}
                textAnchor="middle"
                fontSize="10"
                fill="#3a4250"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="absolute bottom-1 left-1/2 w-[90%] -translate-x-1/2 text-center text-[11px] text-[var(--neu-muted)] sm:bottom-2 sm:text-xs">
        {tool === "falkordb"
          ? "Placeholder for FalkorDB library panel"
          : "Placeholder graph canvas"}
      </p>
    </div>
  );
}
