export const MAX_PDF_SIZE_MB = 50;
export const MAX_PDF_BYTES = MAX_PDF_SIZE_MB * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
export const MAX_DOCUMENTS = 5;
export const MAX_QUESTION_LENGTH = 1_000;

export type LibraryDocument = {
  id: string;
  filename: string;
  status: "processing" | "ready" | "failed";
  pages: number | null;
  error: string | null;
  replacement: { filename: string; status: "processing" | "failed"; error: string | null } | null;
};

export type Library = {
  revision: string;
  documents: LibraryDocument[];
};

export type Citation = {
  id: string;
  versionId: string;
  filename: string;
  page: number;
  excerpt: string;
};

export type Answer =
  | { status: "insufficient_evidence" }
  | {
      status: "answered";
      claims: { text: string; citationIds: string[] }[];
      citations: Citation[];
    };
