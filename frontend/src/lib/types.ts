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
  /** Graphiti group / FalkorDB graph name chosen at create time */
  graphName: string;
  createdAt: string;
  documents: DocumentItem[];
  maybeSame: MaybeSamePair[];
}

/** FalkorDB-safe graph name: letters, numbers, underscore */
export function sanitizeGraphName(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (!cleaned) return "";
  if (/^\d/.test(cleaned)) cleaned = `g_${cleaned}`;
  return cleaned.slice(0, 80);
}

/** Suggest a Falkor graph name from the knowledge base display name */
export function suggestGraphName(kbName: string): string {
  return sanitizeGraphName(kbName) || "knowledge_graph";
}

/** Fallback when an older KB has no graphName saved */
export function graphNameForKb(id: string): string {
  return `kb_${id.replace(/-/g, "")}`;
}

export interface DocumentItem {
  id: string;
  name: string;
  sizeLabel: string;
  status: "queued" | "processing" | "ready" | "error" | "cancelled";
  addedAt: string;
  /** Last upload/index failure message, when status is error */
  error?: string;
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
  neo4j: "Neo4j + Graphiti",
  falkordb: "FalkorDB + Graphiti",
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

/** Short blurbs for the Create page select (full copy lives in help-content) */
export const CHUNKING_SHORT: Record<ChunkingStrategy, string> = {
  semantic: "Pack related paragraphs (~800 chars) — good default",
  paragraph: "One chunk per paragraph",
  sentence: "About three sentences per chunk",
  fixed: "Fixed 600-char windows with overlap",
  whole: "Entire document as one chunk",
};
