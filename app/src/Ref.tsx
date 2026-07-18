import { addressUrl, txUrl } from "./explorer";
import { cn } from "@/lib/utils";

interface RefProps {
  value: string;
  kind: "tx" | "address";
  chainMode: "memory" | "anchor";
  label?: string;
  className?: string;
}

/** Renders a tx/account id as a Solana explorer link (anchor mode) or plain
 * monospace text (memory mode). */
export function Ref({ value, kind, chainMode, label, className }: RefProps) {
  const short = `${value.slice(0, 4)}...${value.slice(-4)}`;
  if (chainMode === "anchor") {
    const href = kind === "tx" ? txUrl(value) : addressUrl(value);
    return (
      <a
        className={cn(
          "font-mono text-xs text-sky-400 underline-offset-2 hover:underline",
          className
        )}
        href={href}
        target="_blank"
        rel="noreferrer"
      >
        {label ? `${label}: ` : ""}
        {short}
      </a>
    );
  }
  return (
    <span className={cn("font-mono text-xs text-muted-foreground", className)}>
      {label ? `${label}: ` : ""}
      {short}
    </span>
  );
}
