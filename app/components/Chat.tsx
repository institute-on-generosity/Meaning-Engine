"use client";

import Link from "next/link";
import { Fragment, createContext, useContext, useEffect, useRef, useState } from "react";
import { citedTags, type Citation } from "@/lib/citations";
import type { AdvisorSummary } from "@/lib/advisors";
import type { Reflection } from "@/lib/reflection";

type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; sources: Citation[]; streaming?: boolean }
  | { role: "system"; kind: "crisis" | "notice" | "error"; content: string };

interface Props {
  advisors: AdvisorSummary[];
  /** Start straight in this advisor's conversation (from a ?advisor= link). */
  initialAdvisor?: string;
  reflectionAfter: number;
  maxChars: number;
  /** Shared-screen mode for convenings: clears itself when idle and offers no downloads. */
  kiosk?: { idleSeconds: number; warningSeconds: number };
  /** Guide title -> full guide on IoG's website (config/guide-links.yaml). */
  guideLinks?: Record<string, string>;
}

const GuideLinks = createContext<Record<string, string>>({});

export default function Chat({ advisors, initialAdvisor, reflectionAfter, maxChars, kiosk, guideLinks = {} }: Props) {
  const mode = kiosk ? "kiosk" : "web";
  const [advisorId, setAdvisorId] = useState<string | null>(
    advisors.some((a) => a.id === initialAdvisor) ? (initialAdvisor as string) : null,
  );
  const started = advisorId !== null;
  const advisor = advisors.find((a) => a.id === advisorId) ?? advisors[0];
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [reflection, setReflection] = useState<Reflection | null>(null);
  const [reflecting, setReflecting] = useState(false);
  const [reflectionError, setReflectionError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  // Set when GuideGPT chose the advisor from a first message (picked: false = it fell back to the default).
  const [autoPick, setAutoPick] = useState<{ picked: boolean } | null>(null);
  const [routing, setRouting] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const lastActivity = useRef(Date.now());
  // When this conversation began (the first message), for the anonymous session-length metric.
  const sessionStart = useRef<number | null>(null);
  const elapsedSeconds = () => (sessionStart.current ? Math.round((Date.now() - sessionStart.current) / 1000) : 0);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reduceMotion ? "auto" : "smooth";
    const end = endRef.current;
    if (!end) return;
    // Follow a reply as it streams in, but never scroll the visitor's own last message off the top:
    // a long reply then stays readable from its first line, and the visitor scrolls on if they want to.
    const users = document.querySelectorAll<HTMLElement>(".thread .msg.user");
    const lastUser = users[users.length - 1];
    if (!lastUser || reflection || reflecting) {
      end.scrollIntoView({ behavior, block: "end" });
      return;
    }
    const composer = document.querySelector<HTMLElement>(".composer")?.offsetHeight ?? 0;
    const userTop = lastUser.getBoundingClientRect().top + window.scrollY - 16;
    const endBottom = end.getBoundingClientRect().bottom + window.scrollY;
    const showEnd = endBottom - (window.innerHeight - composer);
    window.scrollTo({ top: Math.max(0, Math.min(userTop, showEnd)), behavior });
  }, [messages, reflection, reflecting]);

  useEffect(() => {
    if (started && !busy) inputRef.current?.focus();
  }, [started, busy]);

  // Kiosk: after `idleSeconds` without activity, clear everything for the next person.
  useEffect(() => {
    if (!kiosk || !started) return;
    const bump = () => {
      lastActivity.current = Date.now();
      setCountdown(null);
    };
    const events = ["pointerdown", "keydown", "input", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    bump();
    const timer = setInterval(() => {
      const left = kiosk.idleSeconds - Math.floor((Date.now() - lastActivity.current) / 1000);
      if (left <= 0) clearAll();
      else setCountdown(left <= kiosk.warningSeconds ? left : null);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(timer);
    };
  }, [kiosk, started]);

  // A reply or reflection arriving counts as activity, so nobody is cleared mid-read.
  useEffect(() => {
    lastActivity.current = Date.now();
  }, [messages, reflection, busy, reflecting]);

  const userTurns = messages.filter((m) => m.role === "user").length;

  /** The conversation as the API sees it: only real user and assistant turns. */
  function transcript(list: Message[]) {
    return list
      .filter((m): m is Exclude<Message, { role: "system" }> => m.role !== "system" && m.content.trim() !== "")
      .map(({ role, content }) => ({ role, content }));
  }

  /** Every distinct passage cited so far, for the reflection to build on. */
  function citedPassages(list: Message[]) {
    const seen = new Set<string>();
    return list.flatMap((m) =>
      m.role === "assistant"
        ? m.sources.flatMap(({ title, quote }) => {
            const key = `${title}\u0000${quote}`;
            if (seen.has(key)) return [];
            seen.add(key);
            return [{ title, quote }];
          })
        : [],
    );
  }

  function updateLast(fn: (m: Message) => Message) {
    setMessages((prev) => [...prev.slice(0, -1), fn(prev[prev.length - 1])]);
  }

  /**
   * Send a message. By default the draft, to the current advisor, after the conversation so far.
   * From the intro and the advisor switch: given text, to a given advisor, as a fresh conversation.
   */
  async function send(opts: { text?: string; advisorId?: string; fresh?: boolean } = {}) {
    const text = (opts.text ?? draft).trim();
    if (!text || busy) return;
    const toAdvisor = opts.advisorId ?? advisor.id;
    if (sessionStart.current === null) sessionStart.current = Date.now();
    const next: Message[] = [...(opts.fresh ? [] : messages), { role: "user", content: text }];
    setMessages(next);
    if (opts.text === undefined) setDraft("");
    setBusy(true);
    setReflection(null);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: transcript(next), mode, advisor: toAdvisor }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? "Something went wrong. Please try again.");
      }

      setMessages((prev) => [...prev, { role: "assistant", content: "", sources: [], streaming: true }]);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.type === "citation") {
            updateLast((m) => (m.role === "assistant" ? { ...m, sources: [...m.sources, event.citation] } : m));
          } else if (event.type === "text") {
            updateLast((m) => (m.role === "assistant" ? { ...m, content: m.content + event.text } : m));
          } else if (event.type === "crisis" || event.type === "notice" || event.type === "error") {
            setMessages((prev) => [
              ...prev.filter((m) => !(m.role === "assistant" && m.streaming && !m.content)),
              { role: "system", kind: event.type, content: event.text },
            ]);
          }
        }
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev.filter((m) => !(m.role === "assistant" && m.streaming && !m.content)),
        { role: "system", kind: "error", content: err instanceof Error ? err.message : String(err) },
      ]);
    } finally {
      setMessages((prev) =>
        prev
          .filter((m) => !(m.role === "assistant" && m.streaming && !m.content))
          .map((m) => (m.role === "assistant" && m.streaming ? { ...m, streaming: false } : m)),
      );
      setBusy(false);
    }
  }

  async function reflect() {
    setReflecting(true);
    setReflectionError(null);
    try {
      const res = await fetch("/api/reflection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: transcript(messages),
          cited: citedPassages(messages),
          mode,
          advisor: advisor.id,
          seconds: elapsedSeconds(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
      setReflection(data);
    } catch (err) {
      setReflectionError(err instanceof Error ? err.message : String(err));
    } finally {
      setReflecting(false);
    }
  }

  function clearConversation() {
    sessionStart.current = null;
    setMessages([]);
    setReflection(null);
    setReflectionError(null);
    setDraft("");
    setCountdown(null);
  }

  /** From the intro: let GuideGPT pick the advisor for this first message, then send it. */
  async function startWithMessage(text: string) {
    if (routing || !text.trim()) return;
    setRouting(true);
    let id = advisors[0].id;
    let picked = false;
    try {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const out = res.ok ? await res.json() : null;
      if (out && advisors.some((a) => a.id === out.advisor)) {
        id = out.advisor;
        picked = !!out.picked;
      }
    } catch {
      /* the default advisor is a fine start */
    }
    setRouting(false);
    setAdvisorId(id);
    setAutoPick({ picked });
    await send({ text, advisorId: id, fresh: true });
  }

  /** Re-ask the first message to a different advisor, starting the conversation again. */
  async function switchAdvisor(id: string) {
    const first = messages.find((m) => m.role === "user")?.content;
    if (busy || !first) return;
    setAdvisorId(id);
    setAutoPick(null);
    setReflection(null);
    await send({ text: first, advisorId: id, fresh: true });
  }

  /** Back to the welcome screen and advisor choice, with nothing left behind. */
  function clearAll() {
    clearConversation();
    setAdvisorId(null);
    setAutoPick(null);
    window.scrollTo(0, 0);
  }

  function restart() {
    const question = kiosk ? "End this session? Everything on screen will be cleared." : "Start over? This conversation will be cleared.";
    if (messages.length && !confirm(question)) return;
    clearAll();
  }

  if (!started)
    return (
      <Intro
        kiosk={!!kiosk}
        advisors={advisors}
        onChoose={(id) => setAdvisorId(id)}
        onStart={startWithMessage}
        routing={routing}
        maxChars={maxChars}
      />
    );

  return (
    <GuideLinks.Provider value={guideLinks}>
    <div className="app">
      <Header onRestart={restart} restartLabel={kiosk ? "End session" : "Start over"} advisorName={advisor.name} />
      {countdown !== null && (
        <div className="idle" role="alertdialog" aria-labelledby="idle-title">
          <div className="idle-card">
            <p id="idle-title" className="idle-title">Still there?</p>
            <p>
              This screen will clear for the next person in {countdown} {countdown === 1 ? "second" : "seconds"}.
            </p>
            <button
              className="btn-dark"
              autoFocus
              onClick={() => {
                lastActivity.current = Date.now();
                setCountdown(null);
              }}
            >
              I&rsquo;m still here
            </button>
          </div>
        </div>
      )}
      <div className="shell">
      <main className="thread" role="log" aria-live="polite" aria-labelledby="thread-title">
        <h1 id="thread-title" className="visually-hidden">
          Conversation with GuideGPT&rsquo;s {advisor.name}
        </h1>
        {autoPick && (
          <div className="picked-note">
            <p>
              {autoPick.picked
                ? <>GuideGPT picked the <strong>{advisor.name}</strong> for this.</>
                : <>Starting with the <strong>{advisor.name}</strong>.</>}{" "}
              {userTurns <= 1 && "Not the right fit? Ask a different advisor instead:"}
            </p>
            {userTurns <= 1 && (
              <ul>
                {advisors
                  .filter((a) => a.id !== advisor.id)
                  .map((a) => (
                    <li key={a.id}>
                      <button type="button" className="opener" disabled={busy} onClick={() => switchAdvisor(a.id)}>
                        {a.name}
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
        <AssistantBubble content={advisor.opening} sources={[]} />
        {userTurns === 0 && !busy && advisor.examples.length > 0 && (
          <div className="openers">
            <p className="openers-label">Not sure how to start? A phrase or a full sentence both work. Tap one to edit it first:</p>
            <ul>
              {advisor.examples.map((ex) => (
                <li key={ex}>
                  <button
                    type="button"
                    className="opener"
                    onClick={() => {
                      setDraft(ex);
                      inputRef.current?.focus();
                    }}
                  >
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="msg user">
              <span className="visually-hidden">You said: </span>
              <RichText text={m.content} />
            </div>
          ) : m.role === "assistant" ? (
            <AssistantBubble key={i} content={m.content} sources={m.sources} streaming={m.streaming} />
          ) : (
            <div key={i} className={`msg system ${m.kind}`} role={m.kind === "crisis" ? "alert" : undefined}>
              <RichText text={m.content} />
            </div>
          ),
        )}
        {busy && messages[messages.length - 1]?.role === "user" && (
          <div className="msg assistant typing" role="status" aria-label="GuideGPT is thinking">
            <span />
            <span />
            <span />
          </div>
        )}
        {reflecting && <p className="status">Writing your {advisor.reflectionLabel}…</p>}
        {reflectionError && <p className="status error">{reflectionError}</p>}
        {reflection && (
          <>
            <ReflectionCard reflection={reflection} kiosk={!!kiosk} onFinish={clearAll} advisor={advisor} />
            <SurveyCard turns={userTurns} mode={mode} advisor={advisor.id} seconds={elapsedSeconds} />
          </>
        )}
        <div ref={endRef} />
      </main>

      <footer className="composer">
        {userTurns >= reflectionAfter && !reflection && (
          <button className="reflect" onClick={reflect} disabled={busy || reflecting}>
            {reflecting ? `Writing your ${advisor.reflectionLabel}…` : advisor.buttonLabel}
          </button>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <label htmlFor="message" className="visually-hidden">
            Your message
          </label>
          <textarea
            id="message"
            ref={inputRef}
            value={draft}
            maxLength={maxChars}
            rows={2}
            placeholder="Write as much or as little as you like…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            disabled={busy}
          />
          <button type="submit" disabled={busy || !draft.trim()}>
            Send
          </button>
        </form>
        <p className="fineprint">
          An AI reflection tool, not a therapist or financial advisor. In crisis? Call or text 988 (US).
          {kiosk ? (
            " This screen clears itself after a few minutes without activity."
          ) : (
            <>
              {" "}
              <a href="/about" target="_blank" rel="noreferrer">
                About &amp; privacy
              </a>
            </>
          )}
        </p>
      </footer>
      </div>
    </div>
    </GuideLinks.Provider>
  );
}

function Header({
  onRestart,
  restartLabel = "Start over",
  advisorName,
}: {
  onRestart?: () => void;
  restartLabel?: string;
  advisorName?: string;
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <img className="org" src="/iog-logo-white.svg" alt="Institute on Generosity" width={106} height={30} />
          <span className="product">GuideGPT · {advisorName ?? "advisors for your giving"}</span>
        </div>
        {onRestart && (
          <button className="ghost" onClick={onRestart}>
            {restartLabel}
          </button>
        )}
      </div>
    </header>
  );
}

const STEPS = [
  ["Say what\u2019s on your mind", "GuideGPT picks the advisor whose Giving Guides fit, or you choose one. You can switch."],
  ["Talk it through", "One question at a time. When an advisor draws on a Giving Guide, it quotes the passage so you can check."],
  ["Keep the result", "End with a short written reflection or plan, in your own words."],
];

function Intro({
  onChoose,
  onStart,
  routing,
  maxChars,
  kiosk,
  advisors,
}: {
  onChoose: (id: string) => void;
  onStart: (text: string) => void;
  routing: boolean;
  maxChars: number;
  kiosk: boolean;
  advisors: AdvisorSummary[];
}) {
  const [first, setFirst] = useState("");
  return (
    <div className="app">
      <Header />
      <section className="hero">
        <div className="hero-inner">
          <span className="chip">GuideGPT</span>
          <h1>Think through your giving with IoG&rsquo;s Giving Guides</h1>
          <p className="lede">
            Tell us what&rsquo;s on your mind about your giving. GuideGPT matches you with an advisor that draws only on
            the Institute on Generosity&rsquo;s Giving Guides, and quotes the passage behind each idea.
          </p>
          <form
            className="start-box"
            onSubmit={(e) => {
              e.preventDefault();
              onStart(first);
            }}
          >
            <label htmlFor="first-message">What&rsquo;s on your mind about your giving?</label>
            <div className="start-row">
              <textarea
                id="first-message"
                rows={2}
                maxLength={maxChars}
                value={first}
                placeholder="For example: I give to a lot of causes and want to focus."
                onChange={(e) => setFirst(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    onStart(first);
                  }
                }}
                disabled={routing}
              />
              <button type="submit" className="btn-dark" disabled={routing || !first.trim()}>
                {routing ? "Finding an advisor…" : "Start →"}
              </button>
            </div>
          </form>
          <p className="trust">
            10&ndash;15 minutes &middot; Private: nothing is saved &middot; It asks questions and won&rsquo;t tell you where or
            how much to give
          </p>
          <p className="or-pick">Prefer to choose? Start with one of {advisors.length} advisors:</p>
          <ul className="advisors" id="advisors" aria-label="Choose an advisor">
            {advisors.map((a) => (
              <li key={a.id} className="advisor-card">
                <h2>{a.name}</h2>
                <p className="advisor-tagline">{a.tagline}</p>
                <button className="btn-dark" onClick={() => onChoose(a.id)}>
                  Start <span className="visually-hidden">{a.name}</span> →
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="dark">
        <div className="dark-inner">
          <div>
            <p className="eyebrow">How it works</p>
            <h2>One conversation, start to finish</h2>
            <ul className="fine">
              <li>It&rsquo;s an AI, not a therapist or a financial advisor, and it can be wrong.</li>
              <li>
                {kiosk
                  ? "Your conversation is cleared from this screen when you finish or step away."
                  : "Your conversation disappears when you close this page."}
              </li>
              <li>
                In crisis or thinking about harming yourself? Call or text <strong>988</strong> (US) or visit
                findahelpline.com.
              </li>
              <li>
                <Link href={kiosk ? "/about?from=kiosk" : "/about"}>About GuideGPT &amp; your privacy</Link>
              </li>
            </ul>
          </div>
          <ol className="stages">
            {STEPS.map(([name, text], i) => (
              <li key={name}>
                <span className="stage-num">Step {i + 1}</span>
                <div>
                  <h3>{name}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}

function AssistantBubble({ content, sources, streaming }: { content: string; sources: Citation[]; streaming?: boolean }) {
  const cited = streaming ? [] : citedTags(content).flatMap((t) => sources.find((s) => s.tag === t) ?? []);
  return (
    <div className="msg assistant">
      <span className="visually-hidden">GuideGPT: </span>
      <RichText text={content} sources={sources} />
      {cited.length > 0 && (
        <ol className="sources" aria-label="Sources">
          {cited.map((s, i) => (
            <li key={s.tag}>
              {/* "Read the full guide" once per guide, under the last quote from it */}
              <SourceLine source={s} showLink={!cited.slice(i + 1).some((x) => x.title === s.title)} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const QUOTE_CHARS = 240;

function SourceLine({ source, showLink = true }: { source: Citation; showLink?: boolean }) {
  const links = useContext(GuideLinks);
  const quote = source.quote.length > QUOTE_CHARS ? `${source.quote.slice(0, QUOTE_CHARS).trimEnd()}…` : source.quote;
  return (
    <>
      <span className="tag">{source.tag}</span> <span className="source-title">{source.title}</span>
      {quote && <q className="source-quote">{quote}</q>}
      {showLink && links[source.title] && (
        <a className="source-link" href={links[source.title]} target="_blank" rel="noopener noreferrer">
          Read the full guide<span className="visually-hidden"> (opens in a new tab)</span> →
        </a>
      )}
    </>
  );
}

/** Paragraphs, "- " bullet lists, **bold**, *italics*, and [S1] citation markers. No HTML is injected. */
function RichText({ text, sources = [] }: { text: string; sources?: Citation[] }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*[-*] /.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l.replace(/^\s*[-*] /, "")} sources={sources} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inline text={l} sources={sources} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

function Inline({ text, sources }: { text: string; sources: Citation[] }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*?\*|\[S\d+(?:\s*,\s*S\d+)*\])/g);
  return (
    <>
      {parts.map((part, i) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (/^\*[^*\s][^*]*\*$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>;
        const cite = part.match(/^\[(S\d+(?:\s*,\s*S\d+)*)\]$/);
        if (cite) {
          return (
            <sup key={i} className="cite">
              {cite[1].split(/\s*,\s*/).map((tag) => {
                const s = sources.find((x) => x.tag === tag);
                return (
                  <span key={tag} title={s?.title}>
                    {tag}
                  </span>
                );
              })}
            </sup>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

function reflectionAsMarkdown(r: Reflection, advisor: AdvisorSummary): string {
  const lines = [`# ${r.title}`, "", r.summary, ""];
  lines.push("## What you value", "", ...r.values.map((v) => `- **${v.value}**: ${v.evidence}`), "");
  lines.push("## Practices to try", "");
  for (const p of r.practices) {
    lines.push(`- **${p.practice}** ${p.why}`);
    for (const g of p.guides) lines.push(`  - From IoG's ${g}`);
  }
  lines.push("", "## Questions to keep", "", ...r.questions_to_keep.map((q) => `- ${q}`), "");
  lines.push(`_Created with GuideGPT's ${advisor.name}, Institute on Generosity, ${new Date(r.createdAt).toLocaleDateString()}._`);
  return lines.join("\n");
}

function ReflectionCard({
  reflection: r,
  kiosk,
  onFinish,
  advisor,
}: {
  reflection: Reflection;
  kiosk: boolean;
  onFinish: () => void;
  advisor: AdvisorSummary;
}) {
  const label = `Your ${advisor.reflectionLabel}`;
  const [copied, setCopied] = useState(false);

  function download() {
    const blob = new Blob([reflectionAsMarkdown(r, advisor)], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `my-${advisor.reflectionLabel.replace(/\s+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function copy() {
    await navigator.clipboard.writeText(reflectionAsMarkdown(r, advisor));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <article className="reflection" aria-label={label}>
      <p className="eyebrow">{label}</p>
      <h2>{r.title}</h2>
      <RichText text={r.summary} />

      <h3>What you value</h3>
      <ul>
        {r.values.map((v) => (
          <li key={v.value}>
            <strong>{v.value}.</strong> {v.evidence}
          </li>
        ))}
      </ul>

      <h3>Practices to try</h3>
      <ul>
        {r.practices.map((p) => (
          <li key={p.practice}>
            <strong>{p.practice}</strong> {p.why}
            {p.guides.length > 0 && (
              <ul className="sources">
                {p.guides.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      <h3>Questions to keep</h3>
      <ul>
        {r.questions_to_keep.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ul>

      {/* On a shared kiosk screen, nothing is saved to the device: print, then clear. */}
      <div className="actions">
        {kiosk ? (
          <>
            <button onClick={() => window.print()}>Print</button>
            <button onClick={onFinish}>Finish and clear the screen</button>
          </>
        ) : (
          <>
            <button onClick={download}>Download</button>
            <button onClick={copy}>{copied ? "Copied" : "Copy text"}</button>
            <button onClick={() => window.print()}>Print</button>
          </>
        )}
      </div>
    </article>
  );
}

const RATINGS = [
  ["insightful", "Insightful"],
  ["useful", "Useful"],
  ["neutral", "Neutral"],
  ["not_useful", "Not useful"],
] as const;

/** One-question post-session survey (the proposal's "insightful or useful" metric). Anonymous. */
function SurveyCard({
  turns,
  mode,
  advisor,
  seconds,
}: {
  turns: number;
  mode: "web" | "kiosk";
  advisor: string;
  seconds: () => number;
}) {
  const [rating, setRating] = useState<(typeof RATINGS)[number][0] | null>(null);
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function submit() {
    if (!rating) return;
    setStatus("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment, turns, mode, advisor, seconds: seconds() }),
      });
      setStatus(res.ok ? "sent" : "error");
    } catch {
      setStatus("error");
    }
  }

  if (status === "sent") {
    return (
      <section className="survey" aria-live="polite">
        <p className="survey-thanks">Thank you. Your answer helps IoG improve GuideGPT.</p>
      </section>
    );
  }

  return (
    <section className="survey" aria-labelledby="survey-q">
      <p className="eyebrow">One quick question</p>
      <p id="survey-q" className="survey-q">
        How would you describe this conversation?
      </p>
      <div className="ratings" role="group" aria-labelledby="survey-q">
        {RATINGS.map(([value, label]) => (
          <button
            key={value}
            aria-pressed={rating === value}
            className={rating === value ? "rating selected" : "rating"}
            onClick={() => setRating(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <label htmlFor="survey-comment" className="survey-label">
        Anything else? <span>(optional, anonymous)</span>
      </label>
      <textarea
        id="survey-comment"
        value={comment}
        maxLength={1000}
        rows={2}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="survey-actions">
        <button className="btn-dark" onClick={submit} disabled={!rating || status === "sending"}>
          {status === "sending" ? "Sending…" : "Send"}
        </button>
        {status === "error" && <span className="survey-error">That didn&rsquo;t go through. Please try again.</span>}
      </div>
    </section>
  );
}
