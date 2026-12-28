import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Search,
  BookOpen,
  LifeBuoy,
  ChevronDown,
  ChevronUp,
  Send,
  Paperclip,
  Loader2,
  AlertCircle,
  CheckCircle2,
  MessageSquare,
  ExternalLink,
} from "lucide-react";
import { supabase } from "../../../lib/supabase";
import {
  HELP_ARTICLES,
  HELP_CATEGORIES,
  type HelpCategoryId,
} from "../../../data/helpArticles";
import { getCentralVerificationUrl } from "../../../lib/complianceConfig";

interface HelpCenterProps {
  initialCategory?: string | null;
}

interface VendorTicket {
  id: string;
  vendor_id: string;
  issue_type: string;
  title: string;
  description: string | null;
  screenshot_url: string | null;
  priority: string | null;
  status: string | null;
  created_at: string | null;
  last_message_at: string | null;
  unread_for_vendor: boolean;
}

interface TicketMessage {
  id: string;
  ticket_id: string;
  sender_type: string;
  sender_id: string | null;
  message: string;
  created_at: string;
}

const TICKET_ISSUE_TYPES = [
  "Orders & Fulfillment",
  "Inventory & Stock",
  "Product Catalogue",
  "Finance & Settlements",
  "Invoices & GST",
  "POS Integrations",
  "Store Profile & Location",
  "GSTIN / FSSAI / Verification",
  "Login & Notifications",
  "Other",
];

export function HelpCenter({ initialCategory }: HelpCenterProps) {
  const [activeTab, setActiveTab] = useState<"guides" | "tickets">("guides");
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<HelpCategoryId | "all">(
    (initialCategory as HelpCategoryId) || "all",
  );
  const [expandedArticle, setExpandedArticle] = useState<string | null>(
    HELP_ARTICLES[0]?.id || null,
  );

  // Support ticket state
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [tickets, setTickets] = useState<VendorTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [messagesError, setMessagesError] = useState<string>("");
  const [ticketsLoading, setTicketsLoading] = useState(false);

  // Create ticket form
  const [issueType, setIssueType] = useState(TICKET_ISSUE_TYPES[0]);
  const [ticketTitle, setTicketTitle] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [ticketPriority, setTicketPriority] = useState("medium");
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Reply state
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);

  useEffect(() => {
    if (initialCategory && HELP_CATEGORIES.some(c => c.id === initialCategory)) {
      setSelectedCategory(initialCategory as HelpCategoryId);
      setActiveTab("guides");
    }
  }, [initialCategory]);

  const filteredArticles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return HELP_ARTICLES.filter(article => {
      if (selectedCategory !== "all" && article.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        article.title.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q) ||
        article.steps.some(s => s.toLowerCase().includes(q)) ||
        (article.commonErrors || []).some(
          e => e.issue.toLowerCase().includes(q) || e.fix.toLowerCase().includes(q),
        )
      );
    });
  }, [search, selectedCategory]);

  const popularArticles = useMemo(() => HELP_ARTICLES.filter(a => a.popular), []);

  const loadVendorAndTickets = useCallback(async () => {
    setTicketsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: vendor } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      if (!vendor?.id) return;
      setVendorId(vendor.id);

      const { data: rows, error } = await supabase
        .from("vendor_support_tickets")
        .select("id, vendor_id, issue_type, title, description, screenshot_url, priority, status, created_at, last_message_at, unread_for_vendor")
        .eq("vendor_id", vendor.id)
        .order("created_at", { ascending: false })
        .limit(50);

      if (error) throw error;
      setTickets((rows || []) as VendorTicket[]);
    } catch (err) {
      setTicketFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not load support tickets.",
      });
    } finally {
      setTicketsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "tickets") {
      void loadVendorAndTickets();
    }
  }, [activeTab, loadVendorAndTickets]);

  const loadMessages = useCallback(async (ticketId: string) => {
    setMessagesError("");
    const { data, error } = await supabase
      .from("support_ticket_messages")
      .select("id, ticket_id, sender_type, sender_id, message, created_at")
      .eq("ticket_id", ticketId)
      .eq("is_internal", false)
      .order("created_at", { ascending: true });

    if (error) {
      setMessages([]);
      setMessagesError(
        "Support reply thread requires the vendor messaging RLS migration to be applied. Your ticket history remains visible.",
      );
      return;
    }
    setMessages((data || []) as TicketMessage[]);

    // Clear unread_for_vendor via scoped RPC if available
    try {
      await supabase.rpc("mark_vendor_ticket_read", { p_ticket_id: ticketId });
    } catch {
      // Optional RPC may not be migrated yet; keep UI functional.
    }
    setTickets(prev => prev.map(t => (t.id === ticketId ? { ...t, unread_for_vendor: false } : t)));
  }, []);

  useEffect(() => {
    if (selectedTicketId) void loadMessages(selectedTicketId);
  }, [selectedTicketId, loadMessages]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorId) return;
    if (!ticketTitle.trim() || !ticketDescription.trim()) {
      setTicketFeedback({ kind: "err", text: "Please enter a subject and description." });
      return;
    }

    setSubmittingTicket(true);
    setTicketFeedback(null);
    try {
      let screenshotPath: string | null = null;
      if (screenshotFile) {
        if (screenshotFile.size > 5 * 1024 * 1024) {
          throw new Error("Screenshot must be 5 MB or smaller.");
        }
        const allowedMime = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
        if (screenshotFile.type && !allowedMime.includes(screenshotFile.type)) {
          throw new Error("Attachment must be a PNG, JPG, WEBP image, or PDF.");
        }
        const ext = screenshotFile.name.split(".").pop()?.toLowerCase() || "png";
        const safeExt = ["png", "jpg", "jpeg", "webp", "pdf"].includes(ext) ? ext : "png";
        const path = `${vendorId}/ticket-${Date.now()}.${safeExt}`;
        const { error: uploadErr } = await supabase.storage
          .from("ticket-attachments")
          .upload(path, screenshotFile, { contentType: screenshotFile.type || undefined, upsert: false });
        if (uploadErr) {
          throw new Error(`Screenshot upload failed: ${uploadErr.message}`);
        }
        screenshotPath = path;
      }

      const { data: inserted, error } = await supabase
        .from("vendor_support_tickets")
        .insert({
          vendor_id: vendorId,
          issue_type: issueType,
          title: ticketTitle.trim(),
          description: ticketDescription.trim(),
          screenshot_url: screenshotPath,
          priority: ticketPriority.toLowerCase(),
          status: "open",
          unread_for_admin: true,
          unread_for_vendor: false,
        })
        .select("id")
        .single();

      if (error) throw error;

      setTicketTitle("");
      setTicketDescription("");
      setScreenshotFile(null);
      setTicketFeedback({ kind: "ok", text: "Support ticket submitted. Our team will respond shortly." });
      await loadVendorAndTickets();
      if (inserted?.id) setSelectedTicketId(inserted.id);
    } catch (err) {
      setTicketFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not submit ticket.",
      });
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorId || !selectedTicketId || !replyText.trim()) return;

    setSendingReply(true);
    setMessagesError("");
    try {
      const { error } = await supabase.from("support_ticket_messages").insert({
        ticket_id: selectedTicketId,
        sender_type: "vendor",
        sender_id: vendorId,
        message: replyText.trim(),
        is_internal: false,
      });

      if (error) {
        throw new Error(
          "Replies require the vendor support messaging RLS migration. Your reply was not sent.",
        );
      }
      setReplyText("");
      await loadMessages(selectedTicketId);
      await loadVendorAndTickets();
    } catch (err) {
      setMessagesError(err instanceof Error ? err.message : "Could not send reply.");
    } finally {
      setSendingReply(false);
    }
  };

  const activeTicket = tickets.find(t => t.id === selectedTicketId) || null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-4 rounded-2xl bg-[#0D0D0D] p-6 text-white sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#A8E63A]">
            RivoCity Vendor Help Center
          </p>
          <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight">
            Guides, troubleshooting & support
          </h2>
          <p className="mt-1 text-sm text-neutral-300">
            Find step-by-step instructions for running your store or contact RivoCity support.
          </p>
        </div>
        <a
          href={getCentralVerificationUrl("/help")}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#2ECC71] px-4 py-2.5 text-xs font-extrabold text-[#0D0D0D] transition hover:bg-[#A8E63A]"
        >
          Manage Verification
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab("guides")}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            activeTab === "guides"
              ? "bg-[#2ECC71] text-[#0D0D0D]"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300"
          }`}
        >
          <BookOpen className="h-4 w-4" />
          Help Guides
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("tickets")}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            activeTab === "tickets"
              ? "bg-[#2ECC71] text-[#0D0D0D]"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300"
          }`}
        >
          <LifeBuoy className="h-4 w-4" />
          Support Tickets
          {tickets.some(t => t.unread_for_vendor) && (
            <span className="h-2 w-2 rounded-full bg-red-500" />
          )}
        </button>
      </div>

      {activeTab === "guides" ? (
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <aside className="space-y-1.5">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`w-full rounded-xl px-3.5 py-2 text-left text-xs font-bold transition ${
                selectedCategory === "all"
                  ? "bg-[#0D0D0D] text-white dark:bg-[#2ECC71] dark:text-[#0D0D0D]"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900"
              }`}
            >
              All Categories ({HELP_ARTICLES.length})
            </button>
            {HELP_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`w-full rounded-xl px-3.5 py-2 text-left text-xs font-semibold transition ${
                  selectedCategory === cat.id
                    ? "bg-[#0D0D0D] text-white dark:bg-[#2ECC71] dark:text-[#0D0D0D]"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </aside>

          <div className="space-y-4">
            <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search articles, errors, or keywords (e.g., GSTIN, packed, push, pin)..."
                className="w-full bg-transparent text-sm text-[#0D0D0D] outline-none placeholder:text-slate-400 dark:text-white"
              />
            </label>

            {selectedCategory === "all" && !search.trim() && (
              <div className="flex flex-wrap gap-2">
                <span className="self-center text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Popular:
                </span>
                {popularArticles.map(article => (
                  <button
                    key={article.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(article.category);
                      setExpandedArticle(article.id);
                    }}
                    className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-[#2ECC71] dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {article.title}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-3">
              {filteredArticles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center dark:border-slate-800 dark:bg-slate-900/40">
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    No matching articles found
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Try a different search term or open Support Tickets to ask our team.
                  </p>
                </div>
              ) : (
                filteredArticles.map(article => {
                  const isOpen = expandedArticle === article.id;
                  return (
                    <article
                      key={article.id}
                      className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedArticle(isOpen ? null : article.id)}
                        className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left"
                      >
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#16864A] dark:text-[#2ECC71]">
                            {HELP_CATEGORIES.find(c => c.id === article.category)?.label}
                          </p>
                          <h3 className="mt-1 text-sm font-bold text-[#0D0D0D] dark:text-white">
                            {article.title}
                          </h3>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {article.summary}
                          </p>
                        </div>
                        {isOpen ? (
                          <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="space-y-4 border-t border-slate-100 px-5 py-4 dark:border-slate-900">
                          <div>
                            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                              Step-by-step guide
                            </p>
                            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-6 text-slate-700 dark:text-slate-300">
                              {article.steps.map((step, idx) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ol>
                          </div>

                          {article.commonErrors && article.commonErrors.length > 0 && (
                            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/20">
                              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Common errors & solutions
                              </p>
                              {article.commonErrors.map((err, idx) => (
                                <p key={idx} className="text-xs leading-5 text-amber-900 dark:text-amber-200">
                                  <strong>{err.issue}:</strong> {err.fix}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <form
            onSubmit={handleCreateTicket}
            className="h-fit space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-950"
          >
            <h3 className="text-sm font-bold text-[#0D0D0D] dark:text-white">
              Create Support Ticket
            </h3>

            {ticketFeedback && (
              <div
                className={`flex items-start gap-2 rounded-xl p-3 text-xs ${
                  ticketFeedback.kind === "ok"
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
                }`}
              >
                {ticketFeedback.kind === "ok" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{ticketFeedback.text}</span>
              </div>
            )}

            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
              Issue Category
              <select
                value={issueType}
                onChange={e => setIssueType(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal dark:border-slate-800 dark:bg-slate-900"
              >
                {TICKET_ISSUE_TYPES.map(item => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
              Subject
              <input
                required
                value={ticketTitle}
                onChange={e => setTicketTitle(e.target.value)}
                placeholder="Brief summary of the issue"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal dark:border-slate-800 dark:bg-slate-900"
              />
            </label>

            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
              Description
              <textarea
                required
                rows={4}
                value={ticketDescription}
                onChange={e => setTicketDescription(e.target.value)}
                placeholder="Include order number, product name, or error message if relevant..."
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal dark:border-slate-800 dark:bg-slate-900"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                Priority
                <select
                  value={ticketPriority}
                  onChange={e => setTicketPriority(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal dark:border-slate-800 dark:bg-slate-900"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>

              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                Screenshot (optional)
                <span className="mt-1.5 flex cursor-pointer items-center gap-1.5 truncate rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs font-normal text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{screenshotFile ? screenshotFile.name : "Attach (max 5MB)"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={e => setScreenshotFile(e.target.files?.[0] || null)}
                  />
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submittingTicket || !vendorId}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2ECC71] px-4 py-3 text-sm font-extrabold text-[#0D0D0D] transition hover:bg-[#A8E63A] disabled:opacity-50"
            >
              {submittingTicket ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submittingTicket ? "Submitting..." : "Submit Ticket"}
            </button>
          </form>

          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-950">
              <h3 className="text-sm font-bold text-[#0D0D0D] dark:text-white">
                Your Ticket History
              </h3>

              {ticketsLoading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-[#2ECC71]" />
                </div>
              ) : tickets.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No support tickets yet.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {tickets.map(ticket => (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => setSelectedTicketId(ticket.id)}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                        selectedTicketId === ticket.id
                          ? "border-[#2ECC71] bg-emerald-50/40 dark:bg-emerald-950/20"
                          : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-bold text-[#0D0D0D] dark:text-white">
                            {ticket.title}
                          </p>
                          {ticket.unread_for_vendor && (
                            <span className="rounded-full bg-[#2ECC71] px-2 py-0.5 text-[10px] font-bold text-[#0D0D0D]">
                              New reply
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {ticket.issue_type} · {ticket.created_at ? new Date(ticket.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {ticket.status || "Open"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {activeTicket && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-950 space-y-4">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-900">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {activeTicket.issue_type} · {activeTicket.status || "Open"}
                  </p>
                  <h4 className="mt-1 text-base font-bold text-[#0D0D0D] dark:text-white">
                    {activeTicket.title}
                  </h4>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                    {activeTicket.description}
                  </p>
                </div>

                {messagesError && (
                  <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    {messagesError}
                  </p>
                )}

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {messages.length === 0 && !messagesError ? (
                    <p className="flex items-center gap-2 text-xs text-slate-400">
                      <MessageSquare className="h-3.5 w-3.5" />
                      No replies yet.
                    </p>
                  ) : (
                    messages.map(msg => (
                      <div
                        key={msg.id}
                        className={`rounded-xl p-3 text-xs ${
                          msg.sender_type === "vendor"
                            ? "ml-6 bg-[#2ECC71]/15 text-[#0D0D0D] dark:text-white"
                            : "mr-6 bg-slate-100 text-slate-800 dark:bg-slate-900 dark:text-slate-200"
                        }`}
                      >
                        <p className="font-bold capitalize text-[10px] opacity-70">
                          {msg.sender_type === "vendor" ? "You" : "RivoCity Support"} ·{" "}
                          {new Date(msg.created_at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap">{msg.message}</p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSendReply} className="flex gap-2">
                  <input
                    value={replyText}
                    onChange={e => setReplyText(e.target.value)}
                    placeholder="Write a reply to RivoCity Support..."
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-[#2ECC71] dark:border-slate-800 dark:bg-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || !replyText.trim()}
                    className="rounded-xl bg-[#0D0D0D] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#2ECC71] dark:text-[#0D0D0D]"
                  >
                    {sendingReply ? "Sending..." : "Reply"}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
