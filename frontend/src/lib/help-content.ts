import type { ChunkingStrategy } from "./types";

export type HelpTopic = {
  id: string;
  title: string;
  intro: string;
  sections: {
    id: string;
    title: string;
    body: string;
    bestFor?: string;
  }[];
};

/** Mirrors app/src/chunking.py — keep descriptions in sync when strategies change */
export const CHUNKING_HELP: Record<
  ChunkingStrategy,
  { label: string; summary: string; description: string; bestFor: string }
> = {
  semantic: {
    label: "Semantic chunks",
    summary: "Groups related paragraphs into medium-sized passages.",
    description:
      "Splits the document into paragraphs, then packs neighboring paragraphs into chunks of roughly similar length (about 600–1000 characters). This keeps related ideas together without cutting mid-thought as often as fixed windows. Best default for most knowledge bases and GraphRAG entity extraction.",
    bestFor: "General documents, reports, mixed-length articles",
  },
  paragraph: {
    label: "Paragraph by paragraph",
    summary: "One chunk per paragraph (tiny paragraphs are merged).",
    description:
      "Uses blank-line / paragraph breaks as chunk boundaries. Very short paragraphs are merged with the next one so indexing is not flooded with tiny fragments. Good when each paragraph is already a self-contained unit (specs, FAQs, structured notes).",
    bestFor: "Structured docs, FAQs, policy sections",
  },
  sentence: {
    label: "Sentence windows",
    summary: "Groups a few sentences at a time into each chunk.",
    description:
      "Splits text into sentences, then packs about three sentences per chunk. Finer-grained than paragraphs; useful for dense technical writing where a single paragraph covers many topics.",
    bestFor: "Dense technical papers, manuals",
  },
  fixed: {
    label: "Fixed-size windows",
    summary: "Equal-sized character windows with a small overlap.",
    description:
      "Cuts text into fixed-length windows (default 600 characters) with a short overlap so ideas that fall on a boundary are less likely to be lost. Simple and predictable, but can split mid-sentence.",
    bestFor: "Long unstructured text when other splits look messy",
  },
  whole: {
    label: "Whole text",
    summary: "Keeps the entire document as a single chunk.",
    description:
      "Does not split the document. The full cleaned text is indexed as one source. Simple, but large PDFs may overwhelm extraction and lose local detail. Prefer for short documents only.",
    bestFor: "Short PDFs (a few pages) or single-topic notes",
  },
};

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "architecture",
    title: "Architecture",
    intro:
      "In short: the cabinet and the librarian. Wise separates where knowledge lives from how it is read, understood, and filed — so storage stays reliable while intelligence stays flexible.",
    sections: [
      {
        id: "cabinet",
        title: "Graph database — the cabinet",
        body: "Neo4j or FalkorDB is the cabinet: the place where information is stored in an organized, secure way and retrieved when you browse the graph or ask questions. It does not decide what the documents mean — it holds the structured result.",
      },
      {
        id: "librarian",
        title: "Intelligent framework — the librarian",
        body: "Graphiti is the expert librarian: it reads your documents, extracts key facts, notices how content changes over time, and decides what belongs in the cabinet and where each piece should go.",
      },
      {
        id: "together",
        title: "How they work together",
        body: "When you upload a PDF, the librarian processes the text and writes entities and relationships into the cabinet. When you chat or open the Graph tab, Wise reads from that cabinet. Keeping these roles separate means you can swap or scale the database without rewriting how knowledge is extracted.",
      },
    ],
  },
  {
    id: "chunking",
    title: "Chunking strategy",
    intro:
      "When you upload a PDF, Wise splits the extracted text into chunks before building the knowledge graph. The strategy you pick on Create controls how that split happens for every document in that knowledge base.",
    sections: (
      Object.keys(CHUNKING_HELP) as ChunkingStrategy[]
    ).map((id) => ({
      id,
      title: CHUNKING_HELP[id].label,
      body: CHUNKING_HELP[id].description,
      bestFor: CHUNKING_HELP[id].bestFor,
    })),
  },
  {
    id: "knowledge-base",
    title: "Knowledge base",
    intro:
      "A knowledge base is a named workspace: its documents, Falkor graph (if you chose FalkorDB), and chat history context live together.",
    sections: [
      {
        id: "create",
        title: "Create",
        body: "Give it a display name, pick a RAG tool, choose chunking, and (for FalkorDB) set a unique graph name. That graph name is what FalkorDB stores.",
      },
      {
        id: "grow",
        title: "Add documents anytime",
        body: "Open the knowledge base and upload more PDFs. New files are chunked with the same strategy and merged into the existing graph — you do not need to recreate the base.",
      },
    ],
  },
  {
    id: "falkor-graph",
    title: "FalkorDB graph",
    intro:
      "With FalkorDB, Wise uses GraphRAG to extract entities and relationships from your chunks into a named property graph.",
    sections: [
      {
        id: "graph-name",
        title: "Graph name",
        body: "Each knowledge base should use its own Falkor graph name (for example product_research_q3). Avoid reusing the same name or documents from different projects will mix.",
      },
      {
        id: "indexing",
        title: "Indexing",
        body: "Upload extracts text, applies your chunking strategy, then indexes each chunk. The Graph tab shows nodes and edges after indexing finishes.",
      },
    ],
  },
];
