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
    <div className="page-enter welcome-fit mx-auto w-full max-w-6xl gap-2 sm:gap-3 lg:gap-4">
      {/* Hero */}
      <section className="neu-raised relative flex shrink-0 flex-col justify-center overflow-hidden px-4 py-3 sm:px-6 sm:py-4 lg:px-8 lg:py-5">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="anim-pulse-soft absolute -left-10 top-4 h-24 w-24 rounded-full bg-[var(--neu-accent)]/15 blur-3xl sm:h-36 sm:w-36" />
          <div className="anim-float absolute -right-6 top-6 h-28 w-28 rounded-full bg-[#c9d8ef]/35 blur-3xl sm:h-40 sm:w-40" />
        </div>

        <p className="font-display text-2xl font-bold tracking-tight text-[var(--neu-accent)] sm:text-4xl lg:text-5xl">
          Wise
        </p>

        <h1 className="mt-1 max-w-2xl font-display text-base font-semibold leading-snug text-[var(--neu-text)] sm:mt-2 sm:text-2xl lg:text-3xl">
          Knowledge graphs that grow with every document you add.
        </h1>

        <p className="mt-1 max-w-xl text-[11px] leading-snug text-[var(--neu-muted)] sm:mt-2 sm:text-sm lg:text-base">
          Turn docs into a living knowledge graph — Neo4j, FalkorDB, or vector DB —
          then upload, chunk, and chat as it grows.
        </p>

        <div className="mt-2.5 flex w-full flex-row flex-wrap items-center gap-2 sm:mt-3 sm:gap-3">
          <Link href="/create" className="min-w-0 flex-1 sm:flex-none">
            <NeuButton
              variant="accent"
              className="w-full !min-h-9 px-3 py-2 text-xs sm:w-auto sm:!min-h-11 sm:px-5 sm:py-2.5 sm:text-sm"
            >
              Create knowledge
              <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </NeuButton>
          </Link>
          <Link href="/library" className="min-w-0 flex-1 sm:flex-none">
            <NeuButton
              variant="raised"
              className="w-full !min-h-9 px-3 py-2 text-xs sm:w-auto sm:!min-h-11 sm:px-5 sm:py-2.5 sm:text-sm"
            >
              Open library
            </NeuButton>
          </Link>
        </div>
      </section>

      {/* RAG backbone */}
      <section className="flex min-h-0 shrink flex-col gap-1.5 sm:gap-2">
        <div className="flex items-end justify-between gap-2 px-1">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold sm:text-xl lg:text-2xl">
              Choose your RAG backbone
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--neu-muted)] sm:text-sm">
              One studio for graph and vector knowledge — pick the tool that fits each base.
            </p>
          </div>
          <Sparkles className="hidden h-5 w-5 shrink-0 text-[var(--neu-accent)] sm:block" />
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-3 gap-1.5 sm:gap-3">
          {tools.map(({ title, text, icon: Icon }) => (
            <article
              key={title}
              className="neu-raised flex min-h-0 flex-col gap-1 p-2 sm:gap-2 sm:p-4 lg:p-5"
            >
              <div className="neu-raised-sm flex h-8 w-8 items-center justify-center rounded-full text-[var(--neu-accent)] sm:h-11 sm:w-11">
                <Icon className="h-3.5 w-3.5 sm:h-5 sm:w-5" strokeWidth={1.75} />
              </div>
              <h3 className="font-display text-xs font-semibold sm:text-base lg:text-lg">
                {title}
              </h3>
              <p className="line-clamp-3 text-[10px] leading-snug text-[var(--neu-muted)] sm:line-clamp-none sm:text-sm">
                {text}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Incremental knowledge */}
      <section className="neu-inset grid shrink-0 gap-2 p-3 sm:gap-3 sm:p-4 md:grid-cols-[1.2fr_1fr] lg:p-5">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold sm:text-lg lg:text-xl">
            Built for incremental knowledge
          </h2>
          <p className="mt-1 text-[11px] leading-snug text-[var(--neu-muted)] sm:mt-2 sm:text-sm">
            New PDFs merge into the existing graph — no full rebuild. Duplicate-looking
            entities are flagged as{" "}
            <span className="text-[var(--neu-accent-strong)]">maybe same</span> so you stay
            in control.
          </p>
        </div>
        <ul className="grid grid-cols-1 gap-1.5 text-[10px] text-[var(--neu-muted)] sm:gap-2 sm:text-sm">
          <li className="neu-raised-sm rounded-[12px] px-2.5 py-1.5 sm:rounded-[16px] sm:px-4 sm:py-2.5">
            Semantic, paragraph, or whole-text chunking
          </li>
          <li className="neu-raised-sm rounded-[12px] px-2.5 py-1.5 sm:rounded-[16px] sm:px-4 sm:py-2.5">
            Per-base tool: Neo4j · FalkorDB · Vector
          </li>
          <li className="neu-raised-sm rounded-[12px] px-2.5 py-1.5 sm:rounded-[16px] sm:px-4 sm:py-2.5">
            Chat over uploaded documents after indexing
          </li>
        </ul>
      </section>
    </div>
  );
}
