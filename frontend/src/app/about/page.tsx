import { NeuCard } from "@/components/ui/NeuCard";

export default function AboutPage() {
  return (
    <div className="page-enter mx-auto w-full max-w-3xl">
      <header className="mb-6 px-1 sm:mb-8">
        <p className="text-sm font-medium text-[var(--neu-accent)]">About</p>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-4xl">
          Wise design MVP
        </h1>
      </header>

      <NeuCard className="space-y-4 text-sm text-[var(--neu-muted)] sm:text-base">
        <p>
          Wise is a knowledge and graph RAG studio. This frontend is a design-first
          MVP: neumorphic UI, right navigation, create → library → workspace flow,
          document upload, graph placeholder, chat shell, chunking choice, and
          “maybe same” labels.
        </p>
        <p>
          Stack target: <strong className="text-[var(--neu-text)]">Next.js</strong> frontend
          and <strong className="text-[var(--neu-text)]">FastAPI</strong> backend
          (Neo4j, FalkorDB GraphRAG SDK, vector DB). Backend work starts after you approve this design.
        </p>
      </NeuCard>
    </div>
  );
}
