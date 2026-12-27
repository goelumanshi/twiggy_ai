"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronRight, Wrench, CheckCircle2, AlertTriangle } from "lucide-react";
import type { ToolTraceItem } from "@/lib/api";

export function ToolTrace({ items }: { items: ToolTraceItem[] }) {
  const [open, setOpen] = useState(false);
  if (!items || items.length === 0) return null;

  return (
    <div className="mt-2 rounded-xl border border-ink/10 bg-sand/50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium text-muted hover:text-ink"
        aria-expanded={open}
      >
        <span className="flex items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5 text-saffron-500" />
          MCP Tool Trace ({items.length} call{items.length > 1 ? "s" : ""})
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>

      {open && (
        <div className="space-y-2 border-t border-ink/10 p-3">
          {items.map((item, idx) => (
            <div
              key={`${item.toolName}-${idx}`}
              className="rounded-lg border border-ink/10 bg-white p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-ink">
                  {item.isError ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-cardamom-600" />
                  )}
                  <span>{item.toolName}</span>
                </div>
                <span className="text-[10px] text-muted">{item.durationMs} ms</span>
              </div>
              <pre className="mt-1.5 overflow-x-auto rounded bg-ivory p-1.5 font-mono text-[10px] text-muted">
                {JSON.stringify(item.args, null, 2)}
              </pre>
              <div className="mt-1 line-clamp-3 font-mono text-[10px] text-ink/70">
                {item.resultPreview}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
