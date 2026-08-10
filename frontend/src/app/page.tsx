import Link from "next/link";
import { ArrowRight, Database, GitBranch, Network, Sparkles } from "lucide-react";
import { NeuButton } from "@/components/ui/NeuButton";

const tools = [
  {
    title: "Neo4j",
    text: "Property graphs with GraphRAG patterns for rich entity relationships.",
    icon: Network,
  },
  {
    title: "FalkorDB",
    text: "GraphRAG SDK pipelines with a library view of your knowledge graph.",
    icon: GitBranch,
  },
  {
    title: "Vector DB",
    text: "Dense retrieval for fast semantic search across document chunks.",
    icon: Database,
  },
];

export default function LandingPage() {
  return (
    <div className="page-enter welcome-fit mx-auto w-full max-w-6xl">
      {/* Hero */}
      <section className="neu-raised relative overflow-hidden px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="anim-pulse-soft absolute -left-10 top-4 h-24 w-24 rounded-full bg-[var(--neu-accent)]/15 blur-3xl sm:h-36 sm:w-36" />
          <div className="anim-float absolute -right-6 top-6 h-28 w-28 rounded-full bg-[#c9d8ef]/35 blur-3xl sm:h-40 sm:w-40" />
        </div>

        <p className="font-display text-3xl font-bold tracking-tight text-[var(--neu-accent)] sm:text-4xl lg:text-5xl">
          Wise
        </p>

        <h1 className="mt-2 max-w-2xl font-display text-xl font-semibold leading-snug text-[var(--neu-text)] sm:mt-3 sm:text-2xl lg:text-3xl">
          Knowledge graphs that grow with every document you add.
        </h1>

        <p className="mt-2 max-w-xl text-sm leading-relaxed text-[var(--neu-muted)] sm:mt-3 sm:text-base">
          Turn docs into a living knowledge graph — Neo4j, FalkorDB, or vector DB —
          then upload, chunk, and chat as it grows.
        </p>

        <div className="mt-4 flex w-full flex-col gap-2.5 sm:mt-5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <Link href="/create" className="w-full sm:w-auto">
            <NeuButton
              variant="accent"
              className="w-full min-h-11 px-5 py-2.5 text-sm sm:w-auto"
            >
              Create knowledge
              <ArrowRight className="h-4 w-4" />
            </NeuButton>
          </Link>
          <Link href="/library" className="w-full sm:w-auto">
            <NeuButton
              variant="raised"
              className="w-full min-h-11 px-5 py-2.5 text-sm sm:w-auto"
            >
              Open library
            </NeuButton>
          </Link>
        </div>
      </section>

      {/* RAG backbone */}
      <section className="flex flex-col gap-3 sm:gap-4">
        <div className="flex items-end justify-between gap-3 px-1">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold sm:text-xl lg:text-2xl">
              Choose your RAG backbone
            </h2>
            <p className="mt-1 text-sm text-[var(--neu-muted)]">
              One studio for graph and vector knowledge — pick the tool that fits each base.
            </p>
          </div>
          <Sparkles className="hidden h-5 w-5 shrink-0 text-[var(--neu-accent)] sm:block" />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          {tools.map(({ title, text, icon: Icon }) => (
            <article
              key={title}
              className="neu-raised flex flex-col gap-2 p-4 sm:gap-3 sm:p-5"
            >
              <div className="neu-raised-sm flex h-11 w-11 items-center justify-center rounded-full text-[var(--neu-accent)]">
                <Icon className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <h3 className="font-display text-base font-semibold sm:text-lg">
                {title}
              </h3>
              <p className="text-sm leading-relaxed text-[var(--neu-muted)]">{text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Incremental knowledge */}
      <section className="neu-inset grid gap-4 p-4 sm:gap-5 sm:p-5 md:grid-cols-[1.2fr_1fr] lg:p-6">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold sm:text-xl">
            Built for incremental knowledge
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--neu-muted)]">
            New PDFs merge into the existing graph — no full rebuild. Duplicate-looking
            entities are flagged as{" "}
            <span className="text-[var(--neu-accent-strong)]">maybe same</span> so you stay
            in control.
          </p>
        </div>
        <ul className="grid grid-cols-1 gap-2 text-sm text-[var(--neu-muted)]">
          <li className="neu-raised-sm rounded-[16px] px-4 py-2.5">
            Semantic, paragraph, or whole-text chunking
          </li>
          <li className="neu-raised-sm rounded-[16px] px-4 py-2.5">
            Per-base tool: Neo4j · FalkorDB · Vector
          </li>
          <li className="neu-raised-sm rounded-[16px] px-4 py-2.5">
            Chat over uploaded documents after indexing
          </li>
        </ul>
      </section>
    </div>
  );
}
