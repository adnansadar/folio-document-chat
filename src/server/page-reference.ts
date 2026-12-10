import { MAX_PDF_PAGES } from "../shared/contracts";

const ORDINAL_PAGES: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
  sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
};

const ORDINAL_WORDS = Object.keys(ORDINAL_PAGES).join("|");
const PAGE_REFERENCE = new RegExp(
  `\\b(?:page\\s+(?:number\\s+)?(\\d+(?:st|nd|rd|th)?)|` +
  `(\\d+(?:st|nd|rd|th)|${ORDINAL_WORDS})\\s+page)\\b`, "i",
);

export function requestedPage(question: string): { page: number; filenameHint: string | null } | null {
  const match = PAGE_REFERENCE.exec(question);
  if (!match) return null;

  const afterPage = question.slice(match.index + match[0].length);
  if (PAGE_REFERENCE.test(afterPage) || /^\s*(?:[-–—,]|\band\b|\bto\b|\bthrough\b)\s*\d/i.test(afterPage)) {
    return null;
  }

  const token = (match[1] ?? match[2]).toLowerCase();
  const page = ORDINAL_PAGES[token] ?? Number.parseInt(token, 10);
  // An out-of-range request still has a page constraint, so it cannot cite another page.
  const allowedPage = page >= 1 && page <= MAX_PDF_PAGES ? page : 0;

  const name = /^\s+(?:of|in|from)\s+(.+?)\bpdf\b/i.exec(afterPage)?.[1];
  const filenameHint = name?.toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/^(?:(?:the|this|that|my|our|a|an|uploaded|attached)(?:\s+|$))+/, "");

  return { page: allowedPage, filenameHint: filenameHint || null };
}
