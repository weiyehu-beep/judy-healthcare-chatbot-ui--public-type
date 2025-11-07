"use client"

export function QuickActions({ onPick }: { onPick: (s: string) => void }) {
  const items = [
    "Book a virtual visit",
    "Refill a medication",
    "Explain my lab results",
    "Summarize this visit for the patient",
    "Send prescription to pharmacy",
    "Check available doctors today"
  ]

  return (
    <div className="flex flex-wrap justify-center gap-2 px-2 pt-2">
      {items.map(x => (
        <button
          key={x}
          onClick={() => onPick(x)}
          className="rounded-full border border-gray-300 px-3 py-1 text-sm transition-colors duration-150 hover:bg-blue-50 hover:text-blue-700"
        >
          {x}
        </button>
      ))}
    </div>
  )
}
