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
    <div className="page-enter mx-auto flex w-full max-w-6xl flex-col gap-10 sm:gap-14 lg:gap-16 pb-4 sm:pb-8">
      <section className="relative flex min-h-[min(70dvh,640px)] flex-col justify-center overflow-hidden rounded-[24px] px-5 py-10 sm:min-h-[min(72dvh,720px)] sm:rounded-[32px] sm:px-10 sm:py-14 lg:px-14">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="anim-pulse-soft absolute -left-16 top-10 h-40 w-40 rounded-full bg-[var(--neu-accent)]/15 blur-3xl sm:h-56 sm:w-56" />
          <div className="anim-float absolute right-0 top-16 h-48 w-48 rounded-full bg-[#c9d8ef]/40 blur-3xl sm:top-24 sm:h-72 sm:w-72" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(255,255,255,0.55),transparent_45%),radial-gradient(circle_at_80%_30%,rgba(91,134,196,0.12),transparent_40%)]" />
        </div>

        <p className="font-display text-4xl font-bold tracking-tight text-[var(--neu-accent)] sm:text-6xl md:text-7xl">
          Wise
        </p>

        <h1 className="mt-4 max-w-2xl font-display text-2xl font-semibold leading-tight text-[var(--neu-text)] sm:mt-6 sm:text-4xl md:text-5xl">
          Knowledge graphs that grow with every document you add.
        </h1>

        <p className="mt-4 max-w-xl text-sm leading-relaxed text-[var(--neu-muted)] sm:mt-5 sm:text-lg">
          Turn docs into a living knowledge graph — Neo4j, FalkorDB, or vector DB —
          then upload, chunk, and chat as it grows.
        </p>

        <div className="mt-7 flex w-full flex-col gap-3 sm:mt-9 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <Link href="/create" className="w-full sm:w-auto">
            <NeuButton variant="accent" className="w-full sm:w-auto">
              Create knowledge
              <ArrowRight className="h-4 w-4" />
            </NeuButton>
          </Link>
          <Link href="/library" className="w-full sm:w-auto">
            <NeuButton variant="raised" className="w-full sm:w-auto">
              Open library
            </NeuButton>
          </Link>
        </div>
      </section>

      <section className="grid gap-5 sm:gap-6">
        <div className="flex items-end justify-between gap-4 px-1">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold sm:text-3xl">
              Choose your RAG backbone
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-[var(--neu-muted)] sm:text-base">
              One studio for graph and vector knowledge — pick the tool that fits each base.
            </p>
          </div>
          <Sparkles className="hidden h-6 w-6 shrink-0 text-[var(--neu-accent)] sm:block" />
        </div>

        <div className="grid gap-4 sm:gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map(({ title, text, icon: Icon }, index) => (
            <article
              key={title}
              className="neu-raised flex flex-col gap-3 p-5 sm:gap-4 sm:p-6 sm:transition-transform sm:duration-300 sm:hover:-translate-y-1"
              style={{ animationDelay: `${index * 80}ms` }}
            >
              <div className="neu-raised-sm flex h-12 w-12 items-center justify-center rounded-full text-[var(--neu-accent)] sm:h-14 sm:w-14">
                <Icon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={1.75} />
              </div>
              <h3 className="font-display text-lg font-semibold sm:text-xl">{title}</h3>
              <p className="text-sm leading-relaxed text-[var(--neu-muted)]">{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="neu-inset grid gap-5 p-5 sm:gap-6 sm:p-8 md:grid-cols-[1.2fr_1fr]">
        <div>
          <h2 className="font-display text-xl font-semibold sm:text-2xl">
            Built for incremental knowledge
          </h2>
          <p className="mt-3 text-sm text-[var(--neu-muted)] sm:text-base">
            New PDFs merge into the existing graph — no full rebuild. Duplicate-looking
            entities are flagged as{" "}
            <span className="text-[var(--neu-accent-strong)]">maybe same</span> so you stay in control.
          </p>
        </div>
        <ul className="space-y-3 text-sm text-[var(--neu-muted)]">
          <li className="neu-raised-sm rounded-[16px] px-4 py-3">
            Semantic, paragraph, or whole-text chunking
          </li>
          <li className="neu-raised-sm rounded-[16px] px-4 py-3">
            Per-base tool: Neo4j · FalkorDB · Vector
          </li>
          <li className="neu-raised-sm rounded-[16px] px-4 py-3">
            Chat over uploaded documents after indexing
          </li>
        </ul>
      </section>
    </div>
  );
}
