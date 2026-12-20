/** Blocks of a `gembarq-c explain` page (A-36): the small Markdown subset those pages use. */
export type ExplainBlock =
  | { readonly kind: "title"; readonly text: string }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string };

/** Splits an explain page into headings, paragraphs and code blocks. */
export function parseExplain(md: string): ExplainBlock[] {
  const out: ExplainBlock[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "text", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) code.push(lines[i]!);
      out.push({ kind: "code", text: code.join("\n") });
    } else if (line.startsWith("## ")) {
      flush();
      out.push({ kind: "heading", text: line.slice(3).trim() });
    } else if (line.startsWith("# ")) {
      flush();
      out.push({ kind: "title", text: line.slice(2).trim() });
    } else if (line.trim() === "") {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return out;
}
