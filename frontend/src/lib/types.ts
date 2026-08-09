export type RagTool = "neo4j" | "falkordb" | "vector";

export type KnowledgeType = "documents" | "research" | "enterprise" | "custom";

export type ChunkingStrategy =
  | "semantic"
  | "paragraph"
  | "whole"
  | "fixed"
  | "sentence";

export interface KnowledgeBase {
  id: string;
  name: string;
  type: KnowledgeType;
  tool: RagTool;
  chunking: ChunkingStrategy;
  createdAt: string;
  documents: DocumentItem[];
  maybeSame: MaybeSamePair[];
}

export interface DocumentItem {
  id: string;
  name: string;
  sizeLabel: string;
  status: "queued" | "processing" | "ready" | "error" | "cancelled";
  addedAt: string;
}

export interface MaybeSamePair {
  id: string;
  left: string;
  right: string;
  confidence: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

export const TOOL_LABELS: Record<RagTool, string> = {
  neo4j: "Neo4j GraphRAG",
  falkordb: "FalkorDB GraphRAG SDK",
  vector: "Vector Database",
};

export const TYPE_LABELS: Record<KnowledgeType, string> = {
  documents: "Documents",
  research: "Research",
  enterprise: "Enterprise",
  custom: "Custom",
};

export const CHUNKING_LABELS: Record<ChunkingStrategy, string> = {
  semantic: "Semantic chunks",
  paragraph: "Paragraph by paragraph",
  whole: "Whole text",
  fixed: "Fixed-size windows",
  sentence: "Sentence windows",
};
