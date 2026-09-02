"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { label: "RFx",        href: "rfx" },
  { label: "Dispatch",   href: "dispatch" },
  { label: "Inbox",      href: "inbox" },
  { label: "Exceptions", href: "exceptions" },
  { label: "Compare",    href: "compare" },
  { label: "Analyst",    href: "analyst" },
  { label: "Award",      href: "award" },
];

export default function EventNav({ eventId }: { eventId: string }) {
  const pathname = usePathname();

  return (
    <nav className="flex gap-1 border-b">
      {TABS.map(tab => {
        const href = `/events/${eventId}/${tab.href}`;
        const active = pathname.startsWith(href);
        return (
          <Link
            key={tab.href}
            href={href}
            className={cn(
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
              active
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300"
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
