import { Activity, ArrowRight, CheckCircle2, FileCode2, Gauge, GitPullRequest, Search, Terminal, Wrench } from "lucide-react";
import type { Product } from "./ProductBar";

const LOOP = [
  { icon: Search, step: "Diagnose", who: "DevBuddy", text: "Load-tests each endpoint on your machine and finds where it slows down, e.g. 50 database calls per checkout." },
  { icon: FileCode2, step: "Compile", who: "CTXbuddy", text: "Builds a small code packet for the AI, ranked from the slow path DevBuddy measured." },
  { icon: Wrench, step: "Fix", who: "Your AI agent", text: "Writes the change on a branch, with only the code it needs in front of it." },
  { icon: CheckCircle2, step: "Prove", who: "DevBuddy", text: "Runs tests and the same load before and after, compares the answers, and gives a verdict computed by code." },
  { icon: GitPullRequest, step: "Guard", who: "Both", text: "The proof card goes on the pull request; a fix that breaks answers is marked BROKE SOMETHING." },
];

/** First page: what the product is, then a door into each half. */
export function HomeView({ onOpen }: { onOpen: (p: Product) => void }) {
  return (
    <div className="flex-1 overflow-y-auto bg-[#09090b]">
      <section className="border-b border-white/10 bg-gradient-to-b from-[#0d1512] to-[#09090b]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-16 grid gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] items-center">
          <div className="space-y-5">
            <h2 className="text-3xl sm:text-5xl font-semibold leading-[1.05] tracking-tight text-zinc-50">
              Find what makes your app slow, fix it with AI, and prove the fix didn't break anything.
            </h2>
            <p className="text-base text-zinc-300 max-w-xl">
              One performance-engineering product made of two tools joined by a shared evidence packet.
              Every number comes from a measurement; every verdict is computed by code, not by the AI.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onOpen("devbuddy")}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-400 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-sky-300 cursor-pointer"
              >
                <Activity className="w-4 h-4" /> Open DevBuddy <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpen("ctx")}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-300 cursor-pointer"
              >
                <Terminal className="w-4 h-4" /> Open CTXbuddy <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* The loop, drawn: each step names the tool that does it. */}
          <ol className="space-y-2">
            {LOOP.map(({ icon: Icon, step, who, text }, i) => (
              <li key={step} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    who === "DevBuddy" ? "bg-sky-400/15 text-sky-300" : who === "CTXbuddy" ? "bg-emerald-400/15 text-emerald-300" : "bg-zinc-700/40 text-zinc-300"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-zinc-100">
                    {i + 1}. {step} <span className="font-normal text-zinc-500">· {who}</span>
                  </div>
                  <p className="text-sm text-zinc-400">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-6 py-10 grid gap-5 md:grid-cols-2">
        <article className="rounded-2xl border border-sky-400/25 bg-sky-400/[0.04] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sky-300">
            <Activity className="w-5 h-5" />
            <h3 className="text-xl font-semibold text-zinc-50">DevBuddy</h3>
          </div>
          <p className="text-sm text-zinc-300">
            Live load testing on your own machine: CPU and memory, latency and throughput every second, the request
            flow through your code, the five bottleneck rules, and fix proofs with a before/after answer check.
          </p>
          <div className="rounded-xl bg-black/30 p-4">
            <div className="text-xs text-zinc-500">Measured on DevBuddy's demo app, POST /checkout at 100 users</div>
            <div className="mt-1 font-mono text-2xl text-zinc-100">
              1,082 ms <span className="text-zinc-500">→</span> <span className="text-sky-300">142 ms</span>
            </div>
            <div className="text-xs text-zinc-400">p95 after the batch-query fix · tests 4/4 · PROVEN</div>
          </div>
          <button type="button" onClick={() => onOpen("devbuddy")} className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-300 hover:text-sky-200 cursor-pointer">
            Open the live dashboard <ArrowRight className="w-4 h-4" />
          </button>
        </article>

        <article className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.04] p-6 space-y-4">
          <div className="flex items-center gap-2 text-emerald-300">
            <Terminal className="w-5 h-5" />
            <h3 className="text-xl font-semibold text-zinc-50">CTXbuddy</h3>
          </div>
          <p className="text-sm text-zinc-300">
            Gives your AI only the code it needs: an AST graph of your repo, ranked by personalized PageRank, packed into
            four detail levels, and routed to a cheap or a strong model with a syntax check before anything is returned.
          </p>
          <div className="rounded-xl bg-black/30 p-4">
            <div className="text-xs text-zinc-500">Measured live A/B, 120-file app</div>
            <div className="mt-1 font-mono text-2xl text-zinc-100">
              $0.403 <span className="text-zinc-500">→</span> <span className="text-emerald-300">$0.259</span>
            </div>
            <div className="text-xs text-zinc-400">per turn (36% less) · new input tokens 54% fewer</div>
          </div>
          <button type="button" onClick={() => onOpen("ctx")} className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer">
            Open the context compiler <ArrowRight className="w-4 h-4" />
          </button>
        </article>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-6 pb-12">
        <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-5 text-sm text-zinc-400">
          <Gauge className="w-5 h-5 shrink-0 text-zinc-300" />
          <p>
            Agents use both through one MCP server: <code className="text-zinc-200">compile_context</code>,{" "}
            <code className="text-zinc-200">diagnose</code>, <code className="text-zinc-200">prove_fix</code>,{" "}
            <code className="text-zinc-200">job_status</code> and <code className="text-zinc-200">read_evidence</code>.
            The two results above come from separate demos and do not add up.
          </p>
        </div>
      </section>
    </div>
  );
}
