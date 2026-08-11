"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { NeuInput } from "@/components/ui/NeuInput";
import { NeuSelect } from "@/components/ui/NeuSelect";
import { registerKnowledgeBase } from "@/lib/api";
import { useKnowledgeStore } from "@/lib/store";
import {
  CHUNKING_LABELS,
  CHUNKING_SHORT,
  TYPE_LABELS,
  TOOL_LABELS,
  sanitizeGraphName,
  suggestGraphName,
  type ChunkingStrategy,
  type KnowledgeType,
  type RagTool,
} from "@/lib/types";

const typeOptions = (Object.keys(TYPE_LABELS) as KnowledgeType[]).map((value) => ({
  value,
  label: TYPE_LABELS[value],
}));

const toolOptions = (Object.keys(TOOL_LABELS) as RagTool[]).map((value) => ({
  value,
  label: TOOL_LABELS[value],
  description:
    value === "neo4j"
      ? "Graphiti temporal KG on Neo4j"
      : value === "falkordb"
        ? "Graphiti temporal KG on FalkorDB"
        : "Embedding-based retrieval",
}));

const chunkOptions = (Object.keys(CHUNKING_LABELS) as ChunkingStrategy[]).map(
  (value) => ({
    value,
    label: CHUNKING_LABELS[value],
    description: CHUNKING_SHORT[value],
  }),
);

export default function CreateKnowledgePage() {
  const router = useRouter();
  const { createKnowledge } = useKnowledgeStore();
  const [name, setName] = useState("");
  const [graphName, setGraphName] = useState("");
  const [graphTouched, setGraphTouched] = useState(false);
  const [type, setType] = useState<KnowledgeType>("documents");
  const [tool, setTool] = useState<RagTool>("falkordb");
  const [chunking, setChunking] = useState<ChunkingStrategy>("semantic");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) {
      if (!name.trim()) setError("Give this knowledge base a name.");
      return;
    }

    const needsGraph = tool === "falkordb" || tool === "neo4j";
    const resolvedGraph = needsGraph
      ? sanitizeGraphName(graphName) || suggestGraphName(name)
      : undefined;

    if (needsGraph && !resolvedGraph) {
      setError("Enter a graph name (letters, numbers, underscores).");
      return;
    }

    setCreating(true);
    setError("");
    try {
      const kb = createKnowledge({
        name,
        type,
        tool,
        chunking,
        graphName: resolvedGraph,
      });
      // Open workspace immediately — don't block on a slow/hung API register
      router.push(`/library/${kb.id}`);
      if (needsGraph) {
        void registerKnowledgeBase({
          kbId: kb.id,
          name: kb.name,
          graph: kb.graphName,
          chunking: kb.chunking,
          timeoutMs: 8_000,
        }).catch((err) => {
          console.warn("Backend KB register skipped:", err);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create knowledge base");
      setCreating(false);
    }
  };

  return (
    <div className="page-enter mx-auto w-full max-w-2xl">
      <header className="mb-6 px-1 sm:mb-8">
        <p className="text-sm font-medium text-[var(--neu-accent)]">Create</p>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-4xl">
          New knowledge base
        </h1>
        <p className="mt-2 text-sm text-[var(--neu-muted)] sm:text-base">
          Name it, pick a knowledge type, and choose the RAG tool that will power it.
        </p>
      </header>

      <NeuCard>
        <form className="flex flex-col gap-4 sm:gap-5" onSubmit={onSubmit}>
          <NeuInput
            label="Knowledge name"
            placeholder="e.g. Product Research Q3"
            value={name}
            onChange={(e) => {
              const next = e.target.value;
              setName(next);
              setError("");
              if (!graphTouched && (tool === "falkordb" || tool === "neo4j")) {
                setGraphName(suggestGraphName(next));
              }
            }}
          />

          <NeuSelect
            label="Knowledge type"
            value={type}
            options={typeOptions}
            onChange={setType}
          />

          <NeuSelect
            label="RAG tool"
            value={tool}
            options={toolOptions}
            onChange={(next) => {
              setTool(next);
              if (
                (next === "falkordb" || next === "neo4j") &&
                !graphTouched &&
                name.trim()
              ) {
                setGraphName(suggestGraphName(name));
              }
            }}
          />

          {tool === "falkordb" || tool === "neo4j" ? (
            <NeuInput
              label={
                tool === "neo4j"
                  ? "Neo4j / Graphiti group name"
                  : "FalkorDB graph name"
              }
              placeholder="e.g. product_research_q3"
              value={graphName}
              hint={
                tool === "neo4j"
                  ? "Graphiti stores this KB under group_id in Neo4j. Use letters, numbers, and underscores."
                  : "Stored in FalkorDB as this graph (Graphiti database). Use letters, numbers, and underscores."
              }
              onChange={(e) => {
                setGraphTouched(true);
                setGraphName(e.target.value);
                setError("");
              }}
              onBlur={() => {
                const cleaned = sanitizeGraphName(graphName);
                if (cleaned) setGraphName(cleaned);
              }}
            />
          ) : null}

          <NeuSelect
            label="Chunking strategy"
            value={chunking}
            options={chunkOptions}
            onChange={setChunking}
          />
          <p className="px-1 text-xs text-[var(--neu-muted)]">
            Applied when you upload PDFs.{" "}
            <a
              href="/help"
              className="font-medium text-[var(--neu-accent)] underline-offset-2 hover:underline"
            >
              Learn more in Help
            </a>
            .
          </p>

          {error ? (
            <p className="px-1 text-sm text-[var(--neu-danger)]">{error}</p>
          ) : null}

          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <NeuButton
              type="submit"
              variant="accent"
              disabled={creating}
              className="w-full sm:w-auto"
            >
              {creating ? "Creating…" : "Create & open workspace"}
            </NeuButton>
            <NeuButton
              type="button"
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={() => router.push("/library")}
            >
              Go to library
            </NeuButton>
          </div>
        </form>
      </NeuCard>
    </div>
  );
}
