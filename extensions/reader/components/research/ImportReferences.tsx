"use client";

/**
 * "Import a reference file" — a BibTeX, RIS or CSL-JSON export from any
 * reference manager becomes one folder of papers where the tree points
 * (lib/domain/research/server/import.ts). A text link, not a toolbar button:
 * it sits in the empty state and the filters pane, where someone starting
 * out (or looking for more ways in) will find it.
 */

import { useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { withOptimisticTreeRow } from "@/lib/features/content/tree-optimistic";
import { researchApi } from "../../lib/research-api";
import { currentAddTarget } from "../../lib/use-research";

const ACCEPT = ".bib,.bibtex,.ris,.nbib,.json,.txt,application/x-bibtex,application/x-research-info-systems,application/json,text/plain";
const MAX_BYTES = 5 * 1024 * 1024;

export function ImportReferences({ className = "" }: { className?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const importFile = async (file: File) => {
    if (file.size > MAX_BYTES) {
      toast.error("That file is over 5 MB — export it in parts");
      return;
    }
    setBusy(true);
    const target = currentAddTarget();
    const title = file.name.replace(/\.(bib|bibtex|ris|json|txt|nbib)$/i, "") || "Imported references";
    try {
      const text = await file.text();
      const result = await withOptimisticTreeRow(
        { title, contentType: "folder", parentId: target.parentId, place: "top" },
        () => researchApi.importFile({ text, fileName: file.name, parentId: target.parentId }),
        (summary) => summary.folderId
      );
      const skipped = result.skipped.length
        ? `${result.skipped.length} skipped (${[...new Set(result.skipped.map((entry) => entry.reason))].join("; ")})`
        : null;
      if (!result.folderTitle) {
        toast.info("Nothing new to import", {
          description: [result.duplicates ? `${result.duplicates} already in your library` : null, skipped].filter(Boolean).join(" · "),
        });
        return;
      }
      const parts = [`${result.created} added`, result.duplicates ? `${result.duplicates} you already had` : null, skipped].filter(Boolean);
      toast.success(`Imported into “${result.folderTitle}”`, { description: parts.join(" · ") });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        title="BibTeX, RIS or CSL-JSON — from Zotero, Mendeley, Paperpile, EndNote, JabRef…"
        className={`inline-flex items-center gap-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60 ${className}`}
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileUp className="h-3 w-3" />}
        {busy ? "Importing…" : "Import a reference file"}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importFile(file);
        }}
      />
    </>
  );
}
