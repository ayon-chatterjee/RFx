import Link from "next/link";
import { Package, Home, FlaskConical } from "lucide-react";

export default function BuyerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b bg-white sticky top-0 z-40">
        <div className="max-w-screen-2xl mx-auto px-4 h-14 flex items-center gap-4">
          <Link href="/events" className="flex items-center gap-2 font-semibold text-blue-600">
            <Package className="h-5 w-5" />
            Aerchain RFx
          </Link>
          <span className="text-gray-300">|</span>
          <Link href="/events" className="text-sm text-gray-600 hover:text-gray-900 flex items-center gap-1">
            <Home className="h-4 w-4" />
            Events
          </Link>
          <Link href="/eval" className="text-sm text-gray-600 hover:text-gray-900 flex items-center gap-1">
            <FlaskConical className="h-4 w-4" />
            Test your own dataset
          </Link>
        </div>
      </header>
      <main className="flex-1 max-w-screen-2xl mx-auto w-full px-4 py-6">
        {children}
      </main>
    </div>
  );
}
