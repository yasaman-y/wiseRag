"use client";

import { useMemo, useState } from "react";
import { CircleHelp } from "lucide-react";
import { NeuCard } from "@/components/ui/NeuCard";
import { HELP_TOPICS, CHUNKING_HELP } from "@/lib/help-content";
import type { ChunkingStrategy } from "@/lib/types";

export default function HelpPage() {
  const [topicId, setTopicId] = useState(HELP_TOPICS[0]?.id ?? "chunking");
  const topic = useMemo(
    () => HELP_TOPICS.find((t) => t.id === topicId) ?? HELP_TOPICS[0],
    [topicId],
  );

  return (
    <div className="page-enter mx-auto w-full max-w-4xl">
      <header className="mb-6 px-1 sm:mb-8">
        <p className="text-sm font-medium text-[var(--neu-accent)]">Help</p>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-4xl">
          Concepts & how Wise works
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--neu-muted)] sm:text-base">
          Start with Architecture for the cabinet-and-librarian picture, then
          chunking for how uploaded PDFs are split before the graph is built.
        </p>
      </header>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <aside className="flex shrink-0 flex-row gap-2 overflow-x-auto lg:w-52 lg:flex-col lg:overflow-visible">
          {HELP_TOPICS.map((t) => {
            const active = t.id === topic.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTopicId(t.id)}
                className={`neu-raised-sm whitespace-nowrap rounded-2xl px-4 py-3 text-left text-sm font-medium transition-colors ${
                  active
                    ? "neu-accent"
                    : "text-[var(--neu-muted)] hover:text-[var(--neu-accent)]"
                }`}
              >
                {t.title}
              </button>
            );
          })}
        </aside>

        <div className="min-w-0 flex-1 space-y-4">
          <NeuCard className="space-y-3">
            <div className="flex items-start gap-3">
              <div className="neu-raised-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--neu-accent)]">
                <CircleHelp className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-semibold">{topic.title}</h2>
                <p className="mt-2 text-sm text-[var(--neu-muted)] sm:text-base">
                  {topic.intro}
                </p>
              </div>
            </div>
          </NeuCard>

          {topic.sections.map((section) => (
            <NeuCard key={section.id} className="space-y-2">
              <h3 className="font-display text-lg font-semibold">{section.title}</h3>
              <p className="text-sm leading-relaxed text-[var(--neu-muted)] sm:text-base">
                {section.body}
              </p>
              {section.bestFor ? (
                <p className="text-sm text-[var(--neu-text)]">
                  <span className="font-medium text-[var(--neu-accent)]">
                    Best for:{" "}
                  </span>
                  {section.bestFor}
                </p>
              ) : null}
            </NeuCard>
          ))}

          {topic.id === "chunking" ? (
            <NeuCard className="space-y-2">
              <h3 className="font-display text-lg font-semibold">Quick compare</h3>
              <ul className="space-y-2 text-sm text-[var(--neu-muted)]">
                {(Object.keys(CHUNKING_HELP) as ChunkingStrategy[]).map((id) => (
                  <li key={id}>
                    <span className="font-medium text-[var(--neu-text)]">
                      {CHUNKING_HELP[id].label}:{" "}
                    </span>
                    {CHUNKING_HELP[id].summary}
                  </li>
                ))}
              </ul>
            </NeuCard>
          ) : null}
        </div>
      </div>
    </div>
  );
}
