import { useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

type Props = {
  url: string;
  className?: string;
  /** Upper bound for fit-to-width (CSS px). Raise in full-screen viewers for sharper text. Default 1400. */
  maxFitWidth?: number;
};

export default function PdfScrollView({ url, className, maxFitWidth = 1400 }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [err, setErr] = useState<string>("");

  const cleanUrl = useMemo(() => (url || "").trim(), [url]);

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host || !cleanUrl) return;

    host.innerHTML = "";
    setStatus("loading");
    setErr("");

    (async () => {
      try {
        const task = pdfjsLib.getDocument({
          url: cleanUrl,
          // Prevent CORS preflight surprises; we serve via our API anyway.
          withCredentials: false,
        });
        const pdf = await task.promise;
        if (cancelled) return;

        // Render pages vertically (no toolbar/thumbnails).
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          if (cancelled) return;

          const container = document.createElement("div");
          container.className = "w-full flex justify-center py-3";

          const canvas = document.createElement("canvas");
          canvas.className = "max-w-full h-auto rounded-md shadow-sm bg-white";
          container.appendChild(canvas);
          host.appendChild(container);

          // Fit-to-width rendering (high-DPI to avoid blur).
          const viewport0 = page.getViewport({ scale: 1 });
          const cssTargetWidth = Math.min(host.clientWidth || viewport0.width, maxFitWidth);
          const scale = cssTargetWidth / viewport0.width;
          const viewport = page.getViewport({ scale });

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;

          const dpr = Math.max(1, Math.min(4, window.devicePixelRatio || 1));
          // Set CSS size (display size)
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          // Set actual bitmap size (render size)
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.imageSmoothingEnabled = false;

          await page.render({
            canvasContext: ctx,
            viewport,
            transform: [dpr, 0, 0, dpr, 0, 0],
          }).promise;
        }

        if (!cancelled) setStatus("ready");
      } catch (e) {
        if (cancelled) return;
        setStatus("error");
        setErr(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      try {
        host.innerHTML = "";
      } catch {
        // ignore
      }
    };
  }, [cleanUrl, maxFitWidth]);

  return (
    <div className={className}>
      {status === "loading" && (
        <div className="p-3 text-sm text-muted-foreground">Loading PDF…</div>
      )}
      {status === "error" && (
        <div className="p-3 text-sm text-destructive">
          Failed to render PDF: {err || "Unknown error"}
        </div>
      )}
      <div ref={hostRef} />
    </div>
  );
}

