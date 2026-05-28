import * as Tooltip from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { GLOSSARY, type GlossaryTerm } from "@/lib/glossary";
import { cn } from "@/lib/utils";

interface InfoTooltipProps {
  /** Pull the heading + definition from the shared glossary. */
  term?: GlossaryTerm;
  /** Override the tooltip heading. */
  heading?: string;
  /** Override the tooltip body. */
  content?: string;
  /** Optional visible trigger content (e.g. a metric label). Defaults to just the icon. */
  children?: ReactNode;
  className?: string;
  iconClassName?: string;
  side?: "top" | "right" | "bottom" | "left";
}

/**
 * Accessible plain-language tooltip for MMM jargon. Renders a focusable trigger
 * (so it works with keyboard and screen readers) and shows a definition on
 * hover/focus. Pass a glossary `term` for the canonical wording.
 */
export function InfoTooltip({
  term,
  heading,
  content,
  children,
  className,
  iconClassName,
  side = "top",
}: InfoTooltipProps) {
  const entry = term ? GLOSSARY[term] : undefined;
  const title = heading ?? entry?.term ?? "";
  const body = content ?? entry?.definition ?? "";

  if (!body) return <>{children}</>;

  return (
    <Tooltip.Provider delayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            aria-label={title ? `What is ${title}?` : "More information"}
            className={cn(
              "inline-flex items-center gap-1 text-left align-middle",
              "rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
              className,
            )}
          >
            {children}
            <Info
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-gray-400 transition-colors hover:text-gray-600",
                iconClassName,
              )}
              aria-hidden="true"
            />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side={side}
            sideOffset={6}
            collisionPadding={12}
            className="z-50 max-w-xs rounded-lg bg-gray-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg"
          >
            {title && <p className="mb-0.5 font-semibold">{title}</p>}
            <p className="font-normal text-gray-200">{body}</p>
            <Tooltip.Arrow className="fill-gray-900" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
