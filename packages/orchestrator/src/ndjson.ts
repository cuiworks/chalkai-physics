export type NdjsonLineResult =
  | { ok: true; value: unknown; raw: string }
  | { ok: false; error: string; raw: string };

/**
 * Incremental NDJSON parser resilient to partial streaming chunks and accidental
 * markdown code fences emitted by LLMs.
 */
export class NdjsonStreamParser {
  private buffer = "";

  push(chunk: string): NdjsonLineResult[] {
    this.buffer += chunk;
    const out: NdjsonLineResult[] = [];
    let nlIdx = this.buffer.indexOf("\n");
    while (nlIdx !== -1) {
      const line = this.buffer.slice(0, nlIdx);
      this.buffer = this.buffer.slice(nlIdx + 1);
      const parsed = this.parseLine(line);
      if (parsed) out.push(parsed);
      nlIdx = this.buffer.indexOf("\n");
    }
    return out;
  }

  flush(): NdjsonLineResult[] {
    const line = this.buffer;
    this.buffer = "";
    const parsed = this.parseLine(line);
    return parsed ? [parsed] : [];
  }

  private parseLine(rawLine: string): NdjsonLineResult | null {
    const trimmed = rawLine.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("```") || trimmed === "[" || trimmed === "]") return null;
    const cleaned = trimmed.endsWith(",") ? trimmed.slice(0, -1).trim() : trimmed;
    if (!cleaned.startsWith("{")) return null;
    try {
      return { ok: true, value: JSON.parse(cleaned), raw: cleaned };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        raw: cleaned,
      };
    }
  }
}
