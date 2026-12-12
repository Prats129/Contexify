import { isPublicConversationUrl } from "@contexify/assistant-core";
import type { Citation, Message } from "../../types";

export interface ChatSource {
  key: string;
  title: string;
  description?: string;
  url?: string;
  domain?: string;
  page?: number | null;
}

export function getChatSources(
  citations?: Citation[] | null,
  metadata?: Message["metadata"],
): ChatSource[] {
  const sources = new Map<string, ChatSource>();

  function addWebSource(rawUrl: string, title: string, description?: string) {
    const input = rawUrl.trim();
    if (!isPublicConversationUrl(input)) return;
    const url = new URL(input);
    const key = url.href;
    const domain = url.hostname.replace(/^www\./, "");
    if (!sources.has(key)) {
      sources.set(key, {
        key,
        title: title || domain,
        description,
        url: key,
        domain,
      });
    }
  }

  for (const citation of citations ?? []) {
    const [firstLine, ...remaining] = citation.snippet.split(/\r?\n/);
    const title = citation.filename.trim();
    if (!citation.document_id || /^https?:/i.test(citation.document_id)) {
      const hasUrlLine = /^https?:/i.test(firstLine.trim());
      addWebSource(
        hasUrlLine ? firstLine : citation.document_id,
        title,
        hasUrlLine ? remaining.join(" ").trim() : citation.snippet,
      );
      continue;
    }

    const key = `document:${citation.document_id}:${citation.chunk_index}`;
    sources.set(key, {
      key,
      title: title || citation.document_id,
      description: citation.snippet,
      page: citation.page_number,
    });
  }

  for (const search of metadata?.searches ?? []) {
    if (search.status !== "complete") continue;
    for (const source of search.sources ?? [])
      addWebSource(source.url, source.title);
  }
  return [...sources.values()];
}
