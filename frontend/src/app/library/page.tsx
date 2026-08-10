"use client";

import Link from "next/link";
import { useState } from "react";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { LoadingBlock, LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { deleteBackendGraph, type RagToolApi } from "@/lib/api";
import { useKnowledgeStore } from "@/lib/store";
import {
  CHUNKING_LABELS,
  TOOL_LABELS,
  TYPE_LABELS,
  type RagTool,
} from "@/lib/types";

function toolToApi(tool: RagTool): RagToolApi {
  if (tool === "neo4j") return "neo4j";
  if (tool === "vector") return "vector";
  return "falkordb";
}

export default function LibraryPage() {
  const { items, ready, deleteKnowledge, clearLibrary, refresh } =
    useKnowledgeStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");

  const onDeleteOne = async (
    id: string,
    name: string,
    tool: RagTool,
    graphName?: string,
  ) => {
    const ok = window.confirm(
      `Delete “${name}” and wipe its ${TOOL_LABELS[tool]} data?`,
    );
    if (!ok) return;

    setBusyId(id);
    setError("");
    try {
      const result = await deleteBackendGraph(toolToApi(tool), {
        clearFiles: true,
        kbId: id,
        graph: graphName,
      });
      deleteKnowledge(id);
      if (result.warnings?.length) {
        setError(result.warnings[0]);
      }
    } catch (err) {
      // Still drop the library card if the API is down / unreachable
      deleteKnowledge(id);
      setError(
        err instanceof Error
          ? `Removed from library. Backend wipe skipped: ${err.message}`
          : "Removed from library; backend wipe skipped.",
      );
      refresh();
    } finally {
      setBusyId(null);
    }
  };

  const onClearAll = async () => {
    if (!items.length) return;
    const ok = window.confirm(
      "Remove all knowledge bases from the library and wipe FalkorDB, Neo4j, and vector stores?",
    );
    if (!ok) return;

    setClearing(true);
    setError("");
    try {
      await deleteBackendGraph("all", { clearFiles: true });
      clearLibrary();
    } catch (err) {
      // Still clear local library if backends partially failed
      try {
        await deleteBackendGraph("falkordb", { clearFiles: true });
      } catch {
        /* ignore */
      }
      clearLibrary();
      setError(
        err instanceof Error
          ? `Library cleared locally. Backend: ${err.message}`
          : "Library cleared locally; some backends may still have data.",
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="page-enter mx-auto w-full max-w-5xl">
      <header className="mb-6 flex flex-col gap-4 px-1 sm:mb-8 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--neu-accent)]">Library</p>
          <h1 className="mt-1 font-display text-2xl font-semibold sm:text-4xl">
            Your knowledge bases
          </h1>
          <p className="mt-2 text-sm text-[var(--neu-muted)] sm:text-base">
            Select a base to upload documents, inspect the graph, and chat.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {items.length > 0 ? (
            <NeuButton
              type="button"
              variant="ghost"
              disabled={clearing || busyId !== null}
              onClick={() => void onClearAll()}
              className="w-full text-[var(--neu-danger)] sm:w-auto"
            >
              {clearing ? (
                <>
                  <LoadingSpinner size="sm" label="Clearing" />
                  Clearing…
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Clear all
                </>
              )}
            </NeuButton>
          ) : null}
          <Link href="/create" className="w-full sm:w-auto">
            <NeuButton variant="accent" className="w-full sm:w-auto">
              <Plus className="h-4 w-4" />
              Create
            </NeuButton>
          </Link>
        </div>
      </header>

      {error ? (
        <p className="mb-4 text-sm text-[var(--neu-danger)]">{error}</p>
      ) : null}

      {!ready ? (
        <NeuCard inset>
          <LoadingBlock label="Loading library…" />
        </NeuCard>
      ) : items.length === 0 ? (
        <NeuCard inset className="flex flex-col items-center gap-4 px-4 py-10 text-center sm:py-14">
          <div className="neu-raised-sm flex h-16 w-16 items-center justify-center rounded-full text-[var(--neu-muted)]">
            <FolderOpen className="h-7 w-7" />
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold">Library is empty</h2>
            <p className="mt-2 max-w-md text-sm text-[var(--neu-muted)]">
              Create a knowledge base first — it will appear here with a link to its workspace.
            </p>
          </div>
          <Link href="/create" className="w-full max-w-xs sm:w-auto">
            <NeuButton variant="accent" className="w-full sm:w-auto">
              Create your first knowledge
            </NeuButton>
          </Link>
        </NeuCard>
      ) : (
        <div className="grid gap-4 sm:gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((kb) => (
            <article
              key={kb.id}
              className="neu-raised flex h-full flex-col gap-3 p-5 sm:gap-4 sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <Link
                  href={`/library/${kb.id}`}
                  className="min-w-0 font-display text-lg font-semibold truncate hover:underline sm:text-xl"
                >
                  {kb.name}
                </Link>
                <Badge>{TOOL_LABELS[kb.tool]}</Badge>
              </div>
              <p className="text-sm text-[var(--neu-muted)] truncate-2">
                {TYPE_LABELS[kb.type]} · {CHUNKING_LABELS[kb.chunking]}
                {kb.tool === "falkordb" && kb.graphName
                  ? ` · graph “${kb.graphName}”`
                  : ""}
              </p>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--neu-muted)]">
                <span>{kb.documents.length} document(s)</span>
                <span>
                  {new Date(kb.createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link href={`/library/${kb.id}`} className="flex-1">
                  <NeuButton variant="accent" className="w-full">
                    Open
                  </NeuButton>
                </Link>
                <NeuButton
                  type="button"
                  variant="ghost"
                  disabled={busyId === kb.id || clearing}
                  onClick={() =>
                    void onDeleteOne(kb.id, kb.name, kb.tool, kb.graphName)
                  }
                  className="text-[var(--neu-danger)]"
                  aria-label={`Delete ${kb.name}`}
                >
                  {busyId === kb.id ? (
                    <LoadingSpinner size="sm" label="Deleting" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  {busyId === kb.id ? "…" : "Delete"}
                </NeuButton>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
