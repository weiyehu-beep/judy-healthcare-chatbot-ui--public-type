"use client"

import Link from "next/link"
import Image from "next/image"
import { FC } from "react"

interface BrandProps {
  theme?: "dark" | "light"
}

export const Brand: FC<BrandProps> = ({ theme = "dark" }) => {
  return (
    <Link
      className="flex cursor-pointer flex-col items-center gap-3 transition-opacity hover:opacity-80"
      href="https://health.judy.ai" // or your own site if you have one
      target="_blank"
      rel="noopener noreferrer"
    >
      {/* Logo Section */}
      <Image
        src="/judy-logo.png" // make sure your logo file is placed in /public
        alt="Judy Healthcare Logo"
        width={72}
        height={72}
        className="rounded-lg"
        priority
      />

      {/* Title Section */}
      <div className="text-center text-3xl font-semibold tracking-tight">
        Judy Healthcare Chatbot
      </div>

      {/* Tagline (optional) */}
      <p className="text-muted-foreground text-center text-sm">
        Empowering healthcare support with AI-driven insights
      </p>
    </Link>
  )
}
