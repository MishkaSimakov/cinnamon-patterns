// A pattern's rendering, readable: typographic quotes with "…" for the speech side, no
// sentence-start marker, word classes and gaps as chips (logic in lib/render.ts).
import { readablePieces } from "../lib/render.ts";

export function Rendering({ text, speechShare = null }: { text: string; speechShare?: number | null }) {
  const ps = readablePieces(text, speechShare);
  return (
    <span class="rendering">
      {ps.map((p) => {
        const glue = p.sp ? " " : "";
        if (p.kind === "word") return <>{glue}<span class="w">{p.text}</span></>;
        if (p.kind === "speech") return <>{glue}<span class="w speech" title="the words spoken">{p.text}</span></>;
        return <>{glue}<abbr class={`chip chip-${p.kind}`} title={p.title}>{p.text}</abbr></>;
      })}
    </span>
  );
}
