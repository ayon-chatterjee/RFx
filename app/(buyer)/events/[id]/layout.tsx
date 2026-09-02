import Link from "next/link";
import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import EventNav from "./EventNav";

const STATUS_VARIANT: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  DRAFT: "secondary",
  ACTIVE: "success",
  CLOSED: "warning",
  AWARDED: "default",
};

export default async function EventLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  return (
    <div className="flex flex-col gap-4">
      {/* Event header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{event.title}</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {event.category} · {event.deliveryLocation} · Need by {new Date(event.needByDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
          </p>
        </div>
        <Badge variant={STATUS_VARIANT[event.status] ?? "secondary"}>
          {event.status}
        </Badge>
      </div>

      {/* Tab navigation */}
      <EventNav eventId={id} />

      {children}
    </div>
  );
}
