import { formatMarkdownBody } from "./markdownFormatting";

export interface HexoFormatResult { content: string; addedBreaks: number; trimmedLines: number }

export function formatHexoMarkdown(input: string): HexoFormatResult {
  const { content, addedBreaks, trimmedLines } = formatMarkdownBody(input, {
    separateParagraphs: true, indentParagraphs: false,
  });
  return { content, addedBreaks, trimmedLines };
}
