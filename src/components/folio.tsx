"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight, ArrowUp, BookOpen, Check, CircleAlert, FileText, LibraryBig, LoaderCircle,
  LogOut, MessageSquare, RotateCcw, Trash2, Upload, X,
} from "lucide-react";
import {
  MAX_PDF_BYTES, MAX_PDF_PAGES, MAX_PDF_SIZE_MB, MAX_QUESTION_LENGTH,
  type Answer, type Citation, type Library, type LibraryDocument,
} from "../shared/contracts";
import { AuthScreen, authClient, Brand } from "./auth-screen";
import { SourcePane } from "./pdf-source";

class RequestError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new RequestError(body.code, body.error ?? "Something went wrong. Try again.");
  return body as T;
}

type Turn = { id: string; question: string; answer?: Answer; error?: string };

function DeleteDialog({ document, close, remove }: { document: LibraryDocument; close(): void; remove(): Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} className="delete-dialog" aria-labelledby="delete-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) close();
    }}>
      <div className="dialog-icon"><Trash2 size={22} /></div>
      <h2 id="delete-title">Delete this PDF?</h2>
      <p><strong>{document.filename}</strong> will be removed from your library and the current chat will be cleared.</p>
      <div className="dialog-actions">
        <button className="button secondary" type="button" disabled={busy} onClick={close} autoFocus>Cancel</button>
        <button className="button danger" type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await remove();
          } finally {
            setBusy(false);
          }
        }}>{busy ? "Deleting…" : "Delete PDF"}</button>
      </div>
    </dialog>
  );
}

function DocumentCard({ document, replace, remove }: { document: LibraryDocument; replace(): void; remove(): void }) {
  const processing = document.status === "processing" || document.replacement?.status === "processing";

  return (
    <li className="document-card">
      <div className="document-main">
        <span className="file-icon"><FileText size={17} /></span>
        <div className="document-meta">
          <p title={document.filename}>{document.filename}</p>
          <span className={"doc-status " + document.status}>
            {document.status === "processing" ? <LoaderCircle size={12} className="spin" />
              : document.status === "ready" ? <Check size={13} /> : <CircleAlert size={12} />}
            {document.status === "ready" ? "Ready" : document.status === "failed" ? "Failed" : "Processing"}
            {document.pages !== null && " · " + document.pages + (document.pages === 1 ? " page" : " pages")}
          </span>
        </div>
      </div>
      {document.error && <p className="card-error">{document.error}</p>}
      {document.replacement && (
        <p className={document.replacement.error ? "card-error" : "replacement-status"}>
          {document.replacement.error ?? "Indexing replacement. The current version is still ready."}
        </p>
      )}
      <div className="document-actions">
        <button type="button" aria-label={"Replace " + document.filename} onClick={replace} disabled={processing}>
          <RotateCcw size={13} /> {document.status === "failed" ? "Try another PDF" : "Replace"}
        </button>
        <button type="button" aria-label={"Delete " + document.filename} onClick={remove}><Trash2 size={13} /> Delete</button>
      </div>
    </li>
  );
}

function AnswerBody({ answer, open, selected }: {
  answer: Answer;
  open(citation: Citation, button: HTMLButtonElement): void;
  selected?: Citation;
}) {
  if (answer.status === "insufficient_evidence") {
    return (
      <div className="answer-bubble insufficient">
        <p><strong>Couldn't find enough evidence.</strong></p>
        <p>Try a more specific question or add a PDF that covers the topic.</p>
      </div>
    );
  }

  return (
    <div className="answer-bubble">
      {answer.claims.map((claim, index) => (
        <p key={index}>
          {claim.text}
          {claim.citationIds.map((id) => {
            const citation = answer.citations.find((item) => item.id === id);
            if (!citation) return null;
            const number = answer.citations.indexOf(citation) + 1;
            const active = selected?.versionId === citation.versionId
              && selected.page === citation.page && selected.excerpt === citation.excerpt;
            return (
              <button type="button" key={id} className={"citation " + (active ? "selected" : "")}
                aria-label={"Source " + number + ": " + citation.filename + ", page " + citation.page}
                aria-pressed={active} onClick={(event) => open(citation, event.currentTarget)}>{number}</button>
            );
          })}
        </p>
      ))}
    </div>
  );
}

function Workspace({ name, email }: { name: string; email: string }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [libraryError, setLibraryError] = useState("");
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [source, setSource] = useState<Citation>();
  const [deleting, setDeleting] = useState<LibraryDocument>();
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [mobileLibrary, setMobileLibrary] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const replacement = useRef<string>(undefined);
  const revision = useRef<string>(undefined);
  const requestNumber = useRef(0);
  const answerRequest = useRef<AbortController>(undefined);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);

  const ready = library?.documents.filter((document) => document.status === "ready").length ?? 0;
  const processing = library?.documents.some((document) =>
    document.status === "processing" || document.replacement?.status === "processing") ?? false;

  const clearChat = useCallback(() => {
    answerRequest.current?.abort();
    answerRequest.current = undefined;
    setPending(false);
    setTurns([]);
    setSource(undefined);
    setNotice("Your library changed. The chat has been cleared.");
  }, []);

  const refresh = useCallback(async (showError = false) => {
    const number = ++requestNumber.current;
    try {
      const next = await api<Library>("/api/library");
      if (number !== requestNumber.current) return;
      if (revision.current !== undefined && BigInt(revision.current) > BigInt(next.revision)) return;
      if (revision.current !== undefined && revision.current !== next.revision) clearChat();
      revision.current = next.revision;
      setLibrary(next);
      setLibraryError("");
    } catch (error) {
      if (number === requestNumber.current && showError) {
        setLibraryError(error instanceof Error ? error.message : "Could not load your library.");
      }
    }
  }, [clearChat]);

  useEffect(() => {
    void refresh(true);
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, processing ? 1_500 : 7_500);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [processing, refresh]);

  useEffect(() => () => answerRequest.current?.abort(), []);
  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "nearest" });
  }, [turns, pending]);

  function selectFile(documentId?: string) {
    replacement.current = documentId;
    input.current?.click();
  }

  async function upload(file: File) {
    setUploadError("");
    setNotice("");
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setUploadError("Choose a PDF file.");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setUploadError(`This PDF exceeds the ${MAX_PDF_SIZE_MB} MB limit.`);
      return;
    }
    const payload = new FormData();
    payload.set("file", file);
    const path = replacement.current ? "/api/documents/" + replacement.current + "/replacement" : "/api/documents";
    if (window.matchMedia("(max-width: 660px)").matches) setMobileLibrary(true);
    setUploading(true);
    try {
      await api(path, { method: "POST", body: payload });
      await refresh(true);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Could not upload the PDF.");
    } finally {
      setUploading(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    try {
      const result = await api<{ revision: string }>("/api/documents/" + deleting.id, { method: "DELETE" });
      if (revision.current === undefined || BigInt(result.revision) >= BigInt(revision.current)) {
        revision.current = result.revision;
      }
      clearChat();
      setDeleting(undefined);
      await refresh(true);
    } catch (error) {
      setDeleting(undefined);
      setUploadError(error instanceof Error ? error.message : "Could not delete the PDF.");
    }
  }

  async function send(text: string, retry?: string) {
    if (!ready || !text.trim() || answerRequest.current) return;
    const controller = new AbortController();
    answerRequest.current = controller;
    const id = retry ?? crypto.randomUUID();
    if (retry) setTurns((items) => items.map((item) => item.id === id ? { id, question: text } : item));
    else {
      setTurns((items) => [...items, { id, question: text }]);
      setQuestion("");
    }
    setNotice("");
    setPending(true);
    try {
      const result = await api<{ revision: string; answer: Answer }>("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (result.revision !== revision.current) {
        await refresh();
        return;
      }
      setTurns((items) => items.map((item) => item.id === id ? { ...item, answer: result.answer } : item));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof RequestError && error.code === "library_changed") {
        await refresh();
        if (controller.signal.aborted) return;
      }
      const message = error instanceof Error ? error.message : "Could not generate an answer.";
      setTurns((items) => items.map((item) => item.id === id ? { ...item, error: message } : item));
    } finally {
      if (answerRequest.current === controller) {
        answerRequest.current = undefined;
        setPending(false);
      }
    }
  }

  const closeSource = useCallback(() => {
    setSource(undefined);
    requestAnimationFrame(() => sourceButton.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!source) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSource();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [source, closeSource]);

  const questionSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(question.trim());
  };

  return (
    <main className={"workspace" + (source ? " has-source" : "") + (mobileLibrary ? " mobile-library" : "")}>
      <header className="workspace-top">
        <div className="workspace-brand"><Brand /></div>
        <div className="account">
          <span className="account-avatar" aria-hidden="true">{(name.trim()[0] || email[0]).toUpperCase()}</span>
          <span className="account-name">{name || email}</span>
          <button type="button" className="icon-button" aria-label="Sign out" title="Sign out" onClick={async () => {
            try {
              const result = await authClient.signOut();
              if (result.error) throw new Error(result.error.message);
            } catch {
              setNotice("Could not sign out. Try again.");
            }
          }}><LogOut size={18} /></button>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="Workspace view">
        <button type="button" aria-pressed={!mobileLibrary} onClick={() => setMobileLibrary(false)}><MessageSquare size={16} /> Chat</button>
        <button type="button" aria-pressed={mobileLibrary} onClick={() => setMobileLibrary(true)}><LibraryBig size={16} /> Library</button>
      </nav>

      <div className="workspace-grid">
        <aside className="library-pane" aria-labelledby="library-heading">
          <div className="library-heading">
            <div className="section-title"><LibraryBig size={19} /><h2 id="library-heading">Library</h2></div>
            <p>{library ? library.documents.length + " of 5 PDFs" : "Your private PDFs"}</p>
          </div>
          <button type="button" className="button primary upload-button" onClick={() => selectFile()} disabled={uploading}>
            {uploading ? <LoaderCircle size={17} className="spin" /> : <Upload size={17} />}
            {uploading ? "Uploading…" : "Upload PDF"}
          </button>
          <p className="file-help">Up to {MAX_PDF_SIZE_MB} MB and {MAX_PDF_PAGES} pages per PDF. Extracted text is processed by OpenAI.</p>
          {libraryError && (
            <div className="inline-error" role="alert">{libraryError} <button className="text-button" onClick={() => void refresh(true)}>Retry</button></div>
          )}
          {uploadError && <p className="inline-error" role="alert">{uploadError}</p>}
          {!library && !libraryError && <p className="library-empty" role="status">Loading library…</p>}
          {library?.documents.length === 0 && <p className="library-empty">Your uploaded PDFs will appear here.</p>}
          <ul className="document-list">
            {library?.documents.map((document) => (
              <DocumentCard key={document.id} document={document} replace={() => selectFile(document.id)} remove={() => setDeleting(document)} />
            ))}
          </ul>
        </aside>

        <section className="chat-pane" aria-labelledby="chat-heading">
          <header className="chat-top">
            <div className="section-title"><MessageSquare size={19} /><h1 id="chat-heading">Document chat</h1></div>
            <p><span className={ready ? "ready-dot" : "ready-dot idle"} /> {ready === 1 ? "1 PDF ready" : ready + " PDFs ready"}</p>
          </header>

          <div className="chat-history">
            {!turns.length && (
              <div className="chat-empty">
                <span className="empty-icon"><BookOpen size={31} strokeWidth={1.65} /></span>
                <h2>{ready ? "Ask your documents" : processing ? "Getting your documents ready" : "Chat with your PDFs"}</h2>
                <p>{ready ? "Ask a question, then open a citation to read the original passage."
                  : processing ? "You can ask a question as soon as the first PDF is ready."
                  : "Upload a PDF to ask questions and follow each answer back to the page it came from."}</p>
                {!ready && !processing && (
                  <button className="button secondary" type="button" disabled={uploading} onClick={() => selectFile()}>
                    <Upload size={16} /> Upload a PDF <ArrowRight size={15} />
                  </button>
                )}
              </div>
            )}
            {!!turns.length && (
              <div className="conversation" aria-live="polite">
                {turns.map((turn) => (
                  <div key={turn.id} className="turn">
                    <div className="user-bubble">{turn.question}</div>
                    {turn.answer && <AnswerBody answer={turn.answer} selected={source} open={(citation, button) => {
                      sourceButton.current = button;
                      setMobileLibrary(false);
                      setSource(citation);
                    }} />}
                    {turn.error && (
                      <div className="answer-bubble failed-answer" role="alert">
                        <p>{turn.error}</p>
                        <button className="text-button" type="button" disabled={pending || !ready} onClick={() => void send(turn.question, turn.id)}>Try again</button>
                      </div>
                    )}
                    {!turn.answer && !turn.error && pending && (
                      <div className="answer-bubble thinking"><LoaderCircle size={16} className="spin" /> Finding evidence…</div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div ref={chatEnd} />
          </div>

          <div className="composer-area">
            {notice && (
              <div className="workspace-notice" role="status">{notice}
                <button className="icon-button" type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><X size={15} /></button>
              </div>
            )}
            <form className="composer" onSubmit={questionSubmit}>
              <textarea aria-label="Question about your PDFs" placeholder={ready ? "Ask a question about your PDFs…" : "Upload a PDF to start…"}
                rows={2} maxLength={MAX_QUESTION_LENGTH} value={question} disabled={!ready}
                onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void send(question.trim());
                  }
                }} />
              <button className="send-button" type="submit" aria-label="Send question" disabled={pending || !ready || !question.trim()}>
                {pending ? <LoaderCircle size={19} className="spin" /> : <ArrowUp size={20} />}
              </button>
            </form>
            <p className="composer-help">Searches all ready PDFs</p>
          </div>
        </section>

        {source && <SourcePane citation={source} close={closeSource} />}
      </div>
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }} />
      {deleting && <DeleteDialog document={deleting} close={() => setDeleting(undefined)} remove={remove} />}
    </main>
  );
}

export function Folio() {
  const session = authClient.useSession();
  if (session.isPending) return <main className="page-loading"><Brand /><span role="status">Opening workspace…</span></main>;
  if (!session.data) return <AuthScreen />;
  return <Workspace key={session.data.user.id} name={session.data.user.name} email={session.data.user.email} />;
}
