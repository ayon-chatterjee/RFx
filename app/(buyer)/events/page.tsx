import Link from "next/link";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Plus, Package, Calendar, MapPin } from "lucide-react";
import { fmtDate } from "@/lib/utils";

const STATUS_VARIANT: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  DRAFT: "secondary",
  ACTIVE: "success",
  CLOSED: "warning",
  AWARDED: "default",
};

export default async function EventsPage() {
  const events = await db.rfxEvent.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { lines: true, quotes: true, exceptions: true } },
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">RFx Events</h1>
          <p className="text-sm text-gray-500 mt-1">{events.length} event{events.length !== 1 ? "s" : ""}</p>
        </div>
        <Button asChild>
          <Link href="/events/new">
            <Plus className="h-4 w-4 mr-2" />
            New Event
          </Link>
        </Button>
      </div>

      {events.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed rounded-lg">
          <Package className="h-12 w-12 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 font-medium">No RFx events yet</p>
          <p className="text-sm text-gray-400 mt-1">Create one to get started</p>
          <Button asChild className="mt-4" variant="outline">
            <Link href="/events/new">Create RFx Event</Link>
          </Button>
        </div>
      ) : (
        <div className="grid gap-3">
          {events.map(event => (
            <Link
              key={event.id}
              href={`/events/${event.id}/compare`}
              className="block border rounded-lg p-4 bg-white hover:border-blue-300 hover:shadow-sm transition-all"
            >
              <div className="flex items-start justify-between">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-gray-900 truncate">{event.title}</h2>
                    <Badge variant={STATUS_VARIANT[event.status] ?? "secondary"} className="shrink-0">
                      {event.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-gray-500 mt-1">{event.category}</p>
                  <div className="flex items-center gap-4 mt-2 text-xs text-gray-400">
                    <span className="flex items-center gap-1">
                      <MapPin className="h-3 w-3" />
                      {event.deliveryLocation}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      Need by {fmtDate(event.needByDate)}
                    </span>
                  </div>
                </div>
                <div className="flex gap-4 text-center shrink-0 ml-4">
                  <div>
                    <div className="text-lg font-bold text-gray-900">{event._count.lines}</div>
                    <div className="text-xs text-gray-400">lines</div>
                  </div>
                  <div>
                    <div className="text-lg font-bold text-gray-900">{event._count.quotes}</div>
                    <div className="text-xs text-gray-400">quotes</div>
                  </div>
                  {event._count.exceptions > 0 && (
                    <div>
                      <div className="text-lg font-bold text-amber-600">{event._count.exceptions}</div>
                      <div className="text-xs text-amber-500">exceptions</div>
                    </div>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
