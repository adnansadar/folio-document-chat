import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { MAX_PDF_PAGES } from "../shared/contracts";
import { UnreadablePdf } from "./errors";

const MAX_PASSAGES = MAX_PDF_PAGES * 5;

type TextItem = {
  str: string;
  dir: string;
  width: number;
  transform: number[];
};

export type Passage = { page: number; content: string };

export function pageLines(items: TextItem[]): string[] {
  const rows: { y: number; items: TextItem[] }[] = [];
  const ordered = items.filter((item) => item.str.trim()).sort(
    (a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4],
  );

  for (const item of ordered) {
    const y = item.transform[5];
    const row = rows.at(-1);
    if (row && Math.abs(row.y - y) <= 2.5) row.items.push(item);
    else rows.push({ y, items: [item] });
  }

  return rows.map((row) => {
    const rtl = row.items[0]?.dir === "rtl";
    const parts = row.items.sort((a, b) => rtl
      ? b.transform[4] - a.transform[4]
      : a.transform[4] - b.transform[4]);
    let line = "";
    let previous: TextItem | undefined;
    for (const item of parts) {
      if (previous) {
        const gap = rtl
          ? previous.transform[4] - (item.transform[4] + item.width)
          : item.transform[4] - (previous.transform[4] + previous.width);
        const height = Math.max(Math.abs(item.transform[3]), 8);
        line += gap > height * 1.5 ? " | " : gap > height * 0.16 || /\s$/.test(previous.str) ? " " : "";
      }
      line += item.str.trim().replaceAll("\0", "");
      previous = item;
    }
    return line;
  });
}

export function pagePassages(page: number, lines: string[]): Passage[] {
  const limit = 1_400;
  const chunks: Passage[] = [];
  let buffer: string[] = [];
  let length = 0;
  for (const original of lines) {
    for (let offset = 0; offset < original.length; offset += limit) {
      const line = original.slice(offset, offset + limit);
      if (length + line.length + 1 > limit && buffer.length) {
        chunks.push({ page, content: buffer.join("\n") });
        const overlap = buffer.at(-1) ?? "";
        buffer = overlap && overlap.length < 250 && overlap.length + line.length + 1 <= limit
          ? [overlap] : [];
        length = buffer.length ? overlap.length + 1 : 0;
      }
      buffer.push(line);
      length += line.length + 1;
    }
  }
  if (buffer.length) chunks.push({ page, content: buffer.join("\n") });
  return chunks;
}

export async function extractPdf(bytes: Buffer): Promise<{ pages: number; passages: Passage[] }> {
  const task = getDocument({
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: 0,
  });

  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new UnreadablePdf(`This PDF exceeds the ${MAX_PDF_PAGES}-page limit.`);
    }

    const passages: Passage[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      try {
        const text = await page.getTextContent();
        const lines = pageLines(text.items.filter((item): item is TextItem & typeof item => "str" in item));
        if (lines.some((line) => /[\p{L}\p{N}]/u.test(line))) {
          passages.push(...pagePassages(number, lines));
        }
        if (passages.length > MAX_PASSAGES) {
          throw new UnreadablePdf("This PDF has too much extractable text. Try a shorter section.");
        }
      } finally {
        page.cleanup();
      }
    }
    if (!passages.length) {
      throw new UnreadablePdf("No selectable text was found. Try a text-based PDF or run OCR first.");
    }
    return { pages: pdf.numPages, passages };
  } catch (error) {
    if (error instanceof UnreadablePdf) throw error;
    if (error instanceof Error && error.name === "PasswordException") {
      throw new UnreadablePdf("This PDF is password protected. Upload an unlocked copy.");
    }
    throw new UnreadablePdf("The PDF could not be read. Try exporting it again.");
  } finally {
    await task.destroy().catch(() => {});
  }
}
