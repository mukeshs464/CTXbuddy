import { Activity, Home, Terminal } from "lucide-react";

export type Product = "home" | "ctx" | "devbuddy";

const HASH: Record<Product, string> = { home: "", ctx: "#ctxbuddy", devbuddy: "#devbuddy" };

/** The product in the address bar (#ctxbuddy / #devbuddy), so a reload or a shared link keeps it. */
export function productFromHash(hash: string): Product {
  if (hash === "#ctxbuddy") return "ctx";
  if (hash === "#devbuddy") return "devbuddy";
  return "home";
}

export function productHash(p: Product): string {
  return HASH[p];
}

const ITEMS: { id: Product; label: string; icon: typeof Home; active: string }[] = [
  { id: "home", label: "Home", icon: Home, active: "bg-zinc-100 text-zinc-950" },
  { id: "ctx", label: "CTXbuddy", icon: Terminal, active: "bg-emerald-400 text-zinc-950" },
  { id: "devbuddy", label: "DevBuddy", icon: Activity, active: "bg-sky-400 text-zinc-950" },
];

export function ProductBar({ product, onChange }: { product: Product; onChange: (p: Product) => void }) {
  return (
    <div className="relative z-40 flex items-center justify-between gap-3 border-b border-white/10 bg-[#060608] px-4 py-2">
      <button
        type="button"
        onClick={() => onChange("home")}
        className="flex items-center gap-2 font-mono text-sm font-bold tracking-tight text-zinc-100 cursor-pointer"
      >
        <span>CTX</span>
        <span className="text-zinc-500">×</span>
        <span>DevBuddy</span>
      </button>
      <nav aria-label="Product" className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#121218] p-1">
        {ITEMS.map(({ id, label, icon: Icon, active }) => (
          <button
            key={id}
            type="button"
            aria-current={product === id ? "page" : undefined}
            onClick={() => onChange(id)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition cursor-pointer ${
              product === id ? active : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
