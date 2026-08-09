"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { NeuInput } from "@/components/ui/NeuInput";
import { NeuSelect } from "@/components/ui/NeuSelect";
import { useKnowledgeStore } from "@/lib/store";
import {
  CHUNKING_LABELS,
  TYPE_LABELS,
  TOOL_LABELS,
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
      ? "Graph database with GraphRAG"
      : value === "falkordb"
        ? "GraphRAG SDK + library view"
        : "Embedding-based retrieval",
}));

const chunkOptions = (Object.keys(CHUNKING_LABELS) as ChunkingStrategy[]).map(
  (value) => ({
    value,
    label: CHUNKING_LABELS[value],
  }),
);

export default function CreateKnowledgePage() {
  const router = useRouter();
  const { createKnowledge } = useKnowledgeStore();
  const [name, setName] = useState("");
  const [type, setType] = useState<KnowledgeType>("documents");
  const [tool, setTool] = useState<RagTool>("falkordb");
  const [chunking, setChunking] = useState<ChunkingStrategy>("semantic");
  const [error, setError] = useState("");

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give this knowledge base a name.");
      return;
    }
    const kb = createKnowledge({ name, type, tool, chunking });
    router.push(`/library/${kb.id}`);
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
              setName(e.target.value);
              setError("");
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
            onChange={setTool}
          />

          <NeuSelect
            label="Chunking strategy"
            value={chunking}
            options={chunkOptions}
            onChange={setChunking}
          />

          {error ? (
            <p className="px-1 text-sm text-[var(--neu-danger)]">{error}</p>
          ) : null}

          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <NeuButton type="submit" variant="accent" className="w-full sm:w-auto">
              Create & open workspace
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
