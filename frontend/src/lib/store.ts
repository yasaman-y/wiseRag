"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  ChunkingStrategy,
  DocumentItem,
  KnowledgeBase,
  KnowledgeType,
  RagTool,
} from "./types";
import { graphNameForKb, sanitizeGraphName } from "./types";

const STORAGE_KEY = "wise-knowledge-bases";

function normalizeKb(raw: KnowledgeBase): KnowledgeBase {
  return {
    ...raw,
    graphName: raw.graphName || graphNameForKb(raw.id),
  };
}

function readStore(): KnowledgeBase[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const items = raw ? (JSON.parse(raw) as KnowledgeBase[]) : [];
    return items.map(normalizeKb);
  } catch {
    return [];
  }
}

function writeStore(items: KnowledgeBase[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

export function useKnowledgeStore() {
  const [items, setItems] = useState<KnowledgeBase[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setItems(readStore());
    setReady(true);
  }, []);

  const persist = useCallback((next: KnowledgeBase[]) => {
    setItems(next);
    writeStore(next);
  }, []);

  const createKnowledge = useCallback(
    (input: {
      name: string;
      type: KnowledgeType;
      tool: RagTool;
      chunking: ChunkingStrategy;
      graphName?: string;
    }) => {
      const id = crypto.randomUUID();
      const graphName =
        sanitizeGraphName(input.graphName || "") || graphNameForKb(id);
      const existing = readStore();
      if (
        (input.tool === "falkordb" || input.tool === "neo4j") &&
        existing.some(
          (kb) =>
            (kb.tool === "falkordb" || kb.tool === "neo4j") &&
            kb.graphName.toLowerCase() === graphName.toLowerCase(),
        )
      ) {
        throw new Error(
          `Graph name “${graphName}” is already used by another knowledge base.`,
        );
      }
      const kb: KnowledgeBase = {
        id,
        name: input.name.trim(),
        type: input.type,
        tool: input.tool,
        chunking: input.chunking,
        graphName,
        createdAt: new Date().toISOString(),
        documents: [],
        maybeSame: [],
      };
      const next = [kb, ...existing];
      persist(next);
      return kb;
    },
    [persist],
  );

  const getById = useCallback((id: string) => {
    return readStore().find((k) => k.id === id);
  }, []);

  const deleteKnowledge = useCallback(
    (id: string) => {
      const next = readStore().filter((kb) => kb.id !== id);
      persist(next);
    },
    [persist],
  );

  const clearLibrary = useCallback(() => {
    persist([]);
  }, [persist]);

  const addDocument = useCallback(
    (
      id: string,
      file: {
        name: string;
        sizeLabel: string;
        status?: DocumentItem["status"];
        error?: string;
      },
    ) => {
      const current = readStore();
      const next = current.map((kb) => {
        if (kb.id !== id) return kb;
        const status = file.status ?? "ready";
        const existing = kb.documents.find((d) => d.name === file.name);
        const error =
          status === "error"
            ? file.error ?? existing?.error
            : undefined;
        const doc = existing
          ? { ...existing, sizeLabel: file.sizeLabel, status, error }
          : {
              id: crypto.randomUUID(),
              name: file.name,
              sizeLabel: file.sizeLabel,
              status,
              error,
              addedAt: new Date().toISOString(),
            };
        const maybeSame =
          !existing &&
          kb.documents.length > 0 &&
          kb.documents.some((d) =>
            normalizeName(d.name).includes(
              normalizeName(file.name).slice(0, 8),
            ),
          )
            ? [
                {
                  id: crypto.randomUUID(),
                  left: kb.documents[0].name,
                  right: file.name,
                  confidence: 0.72,
                },
                ...kb.maybeSame,
              ]
            : kb.maybeSame;
        const documents = existing
          ? kb.documents.map((d) => (d.name === file.name ? doc : d))
          : [doc, ...kb.documents];
        return { ...kb, documents, maybeSame };
      });
      persist(next);
      return next.find((k) => k.id === id);
    },
    [persist],
  );

  return {
    items,
    ready,
    createKnowledge,
    getById,
    addDocument,
    deleteKnowledge,
    clearLibrary,
    refresh: () => setItems(readStore()),
  };
}

function normalizeName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}
