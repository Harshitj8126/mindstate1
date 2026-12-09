"use client"

import { motion, type Variant } from "framer-motion"
import type { ReactNode } from "react"

type RevealProps = {
  children: ReactNode
  delay?: number
  y?: number
  x?: number
  scale?: number
  className?: string
  once?: boolean
}

/**
 * Reveal — wraps children with a scroll-triggered fade-in-up animation.
 * Mobile-first: prefers-reduced-motion is auto-respected by framer-motion.
 */
export function Reveal({ children, delay = 0, y = 24, x = 0, scale = 1, className, once = true }: RevealProps) {
  const variants: { hidden: Variant; visible: Variant } = {
    hidden: { opacity: 0, y, x, scale: scale !== 1 ? scale : undefined },
    visible: {
      opacity: 1,
      y: 0,
      x: 0,
      scale: 1,
      transition: { duration: 0.6, delay, ease: [0.16, 1, 0.3, 1] },
    },
  }
  return (
    <motion.div
      className={className}
      variants={variants}
      initial="hidden"
      whileInView="visible"
      viewport={{ once, margin: "-80px" }}
    >
      {children}
    </motion.div>
  )
}

/**
 * Stagger — parent container that staggers its <Reveal> children.
 */
export function Stagger({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, margin: "-80px" }}
      transition={{ staggerChildren: 0.08, delayChildren: delay }}
    >
      {children}
    </motion.div>
  )
}

export const fadeUpItem = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] } },
}
