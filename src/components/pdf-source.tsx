"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, X } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Citation } from "../shared/contracts";

export function SourcePane({ citation, close }: { citation: Citation; close(): void }) {
  const [pageNumber, setPageNumber] = useState(citation.page);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState("");
  const [width, setWidth] = useState(0);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    setPageNumber(citation.page);
  }, [citation]);

  useEffect(() => {
    let disposed = false;
    let destroy: (() => Promise<void>) | undefined;
    setPdf(null);
    setLoadError("");
    setRenderedPage(null);

    async function open() {
      try {
        const engine = await import("pdfjs-dist");
        if (disposed) return;
        engine.GlobalWorkerOptions.workerSrc = "/assets/pdf.worker.min.mjs";
        const loading = engine.getDocument({
          url: "/api/sources/" + citation.versionId,
          enableXfa: false,
          withCredentials: true,
        });
        destroy = () => loading.destroy();
        const result = await loading.promise;
        if (!disposed) setPdf(result);
      } catch {
        if (!disposed) setLoadError("The PDF is no longer available or could not be opened.");
      }
    }

    void open();
    return () => {
      disposed = true;
      void destroy?.().catch(() => {});
    };
  }, [citation.versionId]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !pdf || !width) return;
    const document = pdf;
    const target = element;
    let disposed = false;
    let rendering: RenderTask | undefined;

    async function renderPage() {
      try {
        const page = await document.getPage(pageNumber);
        if (disposed) return;
        const natural = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scale = Math.min(width / natural.width, 1100 / natural.height, 2);
        const viewport = page.getViewport({ scale: scale * dpr });
        target.width = Math.floor(viewport.width);
        target.height = Math.floor(viewport.height);
        target.style.width = Math.floor(viewport.width / dpr) + "px";
        target.style.height = "auto";
        rendering = page.render({ canvas: target, viewport });
        await rendering.promise;
        if (!disposed) setRenderedPage(pageNumber);
      } catch {
        if (!disposed) setLoadError("Could not display this page.");
      }
    }

    void renderPage();
    return () => {
      disposed = true;
      rendering?.cancel();
    };
  }, [pdf, width, pageNumber]);

  const changePage = (page: number) => {
    setLoadError("");
    setPageNumber(page);
  };

  return (
    <aside className="source-pane" aria-labelledby="source-heading">
      <header className="source-top">
        <button type="button" className="icon-button source-back" aria-label="Back to chat" onClick={close}><ArrowLeft size={20} /></button>
        <div className="source-title"><FileText size={19} /><h2 tabIndex={-1} ref={heading} id="source-heading">Source</h2></div>
        <button type="button" className="icon-button source-close" aria-label="Close source" onClick={close}><X size={20} /></button>
      </header>
      <div className="source-content">
        <div className="source-details">
          <h3>{citation.filename}</h3>
          <div className="excerpt-label">Page {citation.page} · Supporting passage</div>
          <blockquote>{citation.excerpt}</blockquote>
        </div>
        <div className="page-controls">
          <span>{pdf ? "Page " + pageNumber + " of " + pdf.numPages : "Page " + pageNumber}</span>
          <div>
            <button type="button" className="icon-button" aria-label="Previous PDF page" onClick={() => changePage(pageNumber - 1)} disabled={!pdf || pageNumber <= 1}><ChevronLeft size={18} /></button>
            <button type="button" className="icon-button" aria-label="Next PDF page" onClick={() => changePage(pageNumber + 1)} disabled={!pdf || pageNumber >= pdf.numPages}><ChevronRight size={18} /></button>
          </div>
        </div>
        <div className="pdf-surface">
          <div className="pdf-frame" ref={frame}>
            {loadError ? <p className="viewer-status" role="alert">{loadError}</p>
              : renderedPage !== pageNumber && <p className="viewer-status" role="status">Opening page…</p>}
            <canvas ref={canvas} hidden={Boolean(loadError) || renderedPage !== pageNumber} aria-label={"PDF preview of page " + pageNumber} />
          </div>
        </div>
      </div>
    </aside>
  );
}
