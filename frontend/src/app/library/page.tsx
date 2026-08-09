"use client";

import Link from "next/link";
import { FolderOpen, Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { NeuButton } from "@/components/ui/NeuButton";
import { NeuCard } from "@/components/ui/NeuCard";
import { useKnowledgeStore } from "@/lib/store";
import { CHUNKING_LABELS, TOOL_LABELS, TYPE_LABELS } from "@/lib/types";

export default function LibraryPage() {
  const { items, ready } = useKnowledgeStore();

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
        <Link href="/create" className="w-full sm:w-auto">
          <NeuButton variant="accent" className="w-full sm:w-auto">
            <Plus className="h-4 w-4" />
            Create
          </NeuButton>
        </Link>
      </header>

      {!ready ? (
        <NeuCard inset>
          <p className="text-[var(--neu-muted)]">Loading library…</p>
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
            <Link key={kb.id} href={`/library/${kb.id}`} className="group min-w-0">
              <article className="neu-raised flex h-full flex-col gap-3 p-5 sm:gap-4 sm:p-6 sm:transition-transform sm:duration-300 sm:group-hover:-translate-y-1">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 font-display text-lg font-semibold truncate sm:text-xl">
                    {kb.name}
                  </h2>
                  <Badge>{TOOL_LABELS[kb.tool]}</Badge>
                </div>
                <p className="text-sm text-[var(--neu-muted)] truncate-2">
                  {TYPE_LABELS[kb.type]} · {CHUNKING_LABELS[kb.chunking]}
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
              </article>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
