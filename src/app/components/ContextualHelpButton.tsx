import React, { useState } from "react";
import { HelpCircle, X, ChevronDown, ChevronUp, ArrowRight, AlertCircle } from "lucide-react";
import {
  CONTEXT_LABELS,
  getArticlesForContext,
  type HelpPageContext,
} from "../../data/helpArticles";

interface ContextualHelpButtonProps {
  context: HelpPageContext;
  onOpenHelpCenter?: (category?: string) => void;
  className?: string;
}

export function ContextualHelpButton({
  context,
  onOpenHelpCenter,
  className = "",
}: ContextualHelpButtonProps) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const articles = getArticlesForContext(context);

  const handleOpen = () => {
    setOpen(true);
    if (articles.length > 0 && !expandedId) {
      setExpandedId(articles[0].id);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title={CONTEXT_LABELS[context]}
        aria-label={CONTEXT_LABELS[context]}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-[#2ECC71] hover:text-[#0D0D0D] dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-[#2ECC71] ${className}`}
      >
        <HelpCircle className="h-3.5 w-3.5 text-[#2ECC71]" />
        <span className="hidden sm:inline">Help</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[130] flex justify-end bg-black/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label={CONTEXT_LABELS[context]}
        >
          <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl dark:bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2ECC71]/15 text-[#16864A] dark:text-[#2ECC71]">
                  <HelpCircle className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0D0D0D] dark:text-white">
                    {CONTEXT_LABELS[context]}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Quick guidance for this page
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close help drawer"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {articles.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No specific articles are tagged for this page yet. Open the full Help Center for all guides.
                </p>
              ) : (
                articles.map(article => {
                  const isExpanded = expandedId === article.id;
                  return (
                    <div
                      key={article.id}
                      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : article.id)}
                        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left"
                      >
                        <div>
                          <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                            {article.title}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {article.summary}
                          </p>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="space-y-3 border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                          <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-slate-700 dark:text-slate-300">
                            {article.steps.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>

                          {article.commonErrors && article.commonErrors.length > 0 && (
                            <div className="space-y-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/20">
                              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Common issues
                              </p>
                              {article.commonErrors.map((err, idx) => (
                                <div key={idx} className="text-xs text-amber-900 dark:text-amber-200">
                                  <span className="font-semibold">{err.issue}:</span> {err.fix}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  if (onOpenHelpCenter) {
                    onOpenHelpCenter(articles[0]?.category);
                  } else {
                    window.dispatchEvent(
                      new CustomEvent("rivo-open-help-center", {
                        detail: { category: articles[0]?.category || null },
                      }),
                    );
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0D0D0D] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-neutral-800 dark:bg-[#2ECC71] dark:text-[#0D0D0D]"
              >
                Open Full Help Center & Support Tickets
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
