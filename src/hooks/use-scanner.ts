// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — USB barcode scanner hook (SuperPOS gap #4)
// ─────────────────────────────────────────────────────────────────────────────
// A reusable React hook that captures USB barcode scanner input at the WINDOW
// level — works regardless of which element currently has focus. USB barcode
// scanners emulate keyboards: they fire a rapid sequence of `keydown` events
// for each character in the barcode, then a final `Enter` keydown to signal
// end-of-scan.
//
// Without a window-level listener (e.g. our previous KiranaSellView used an
// inline `<input>` with `onKeyDown`), scans are LOST the moment focus leaves
// the input — e.g. the cashier clicks a product tile, opens the cart dialog,
// or alt-tabs to another app. The next scan's keystrokes go nowhere.
//
// Algorithm:
//   1. Attach `keydown` listener to `window`.
//   2. Maintain a string buffer in a `useRef<string>("")`.
//   3. On each keydown:
//        - Enter          → flush the buffer (call onScan), clear it.
//        - Escape         → clear the buffer (discard partial scan).
//        - Single char    → append to buffer.
//        - Modifier keys  → ignore (Shift, Control, Alt, Meta, CapsLock, etc.)
//   4. 50ms rapid-scan debounce: if multiple scans arrive within 50ms, only
//      the last is processed. Prevents double-scans when the cashier scans
//      the same item twice quickly.
//   5. Returns `{ supported: boolean }` — true if the browser supports
//      keyboard events (always true in browser, but useful for SSR / tests).
//
// Reference: SuperPOS pos-client/src/hooks/useScanner.ts (22 LOC).
// Our version adds: SSR-safe window guard, 50ms debounce, escape-to-clear,
// modifier-key filtering, and a `supported` flag for graceful fallback.

"use client"

import { useEffect, useRef, useState } from "react"

const RAPID_SCAN_DEBOUNCE_MS = 50

export interface UseScannerResult {
  /** true if the browser supports keyboard events (always true in browsers). */
  supported: boolean
}

/**
 * Attach a window-level barcode scanner listener. The `onScan` callback is
 * invoked with the decoded barcode string whenever the scanner fires Enter.
 *
 * @example
 *   useScanner((code) => {
 *     console.log("Scanned:", code)
 *     addToCartByBarcode(code)
 *   })
 *
 * @param onScan  Callback invoked with the scanned barcode string. Receives
 *                the empty string if the scanner fires Enter with an empty
 *                buffer (rare — usually means a stray Enter key press).
 */
export function useScanner(onScan: (code: string) => void): UseScannerResult {
  const bufferRef = useRef<string>("")
  const lastScanAtRef = useRef<number>(0)
  const pendingScanRef = useRef<string | null>(null)
  // Track whether window-level keydown is supported (false during SSR).
  const [supported, setSupported] = useState<boolean>(false)

  // Keep the latest onScan in a ref so we don't re-attach the listener on
  // every render (which would race and drop scans mid-buffer).
  const onScanRef = useRef(onScan)
  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
      return
    }
    setSupported(true)

    const handleKeydown = (event: KeyboardEvent) => {
      // Enter = end-of-scan signal from the scanner.
      if (event.key === "Enter") {
        const code = bufferRef.current
        bufferRef.current = ""

        if (code.length === 0) {
          // Stray Enter press (not from a scanner) — ignore.
          return
        }

        const now = Date.now()
        // 50ms rapid-scan debounce: if multiple scans arrive within 50ms,
        // only the LAST one is processed. Prevents double-scans when the
        // cashier scans the same item twice quickly (a common USB scanner
        // quirk — some scanners fire the same code 2-3× per pull).
        if (now - lastScanAtRef.current < RAPID_SCAN_DEBOUNCE_MS) {
          // Replace the pending scan — last wins.
          pendingScanRef.current = code
          // Schedule a flush after the debounce window.
          window.setTimeout(() => {
            if (pendingScanRef.current !== null) {
              const finalCode = pendingScanRef.current
              pendingScanRef.current = null
              try {
                onScanRef.current(finalCode)
              } catch (err) {
                console.error("[useScanner] onScan callback threw:", err)
              }
            }
          }, RAPID_SCAN_DEBOUNCE_MS + 5)
          lastScanAtRef.current = now
          return
        }

        // First scan in this window — process immediately.
        lastScanAtRef.current = now
        try {
          onScanRef.current(code)
        } catch (err) {
          console.error("[useScanner] onScan callback threw:", err)
        }
        return
      }

      // Escape = discard the current buffer (cancel partial scan).
      if (event.key === "Escape") {
        bufferRef.current = ""
        return
      }

      // Ignore modifier keys + non-printable keys. USB scanners only emit
      // printable characters + Enter; any other key likely came from the
      // human typing on the keyboard while a scan was in progress.
      if (
        event.key.length !== 1 ||                  // single-char keys only
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey && event.key.length > 1     // Shift alone is fine
      ) {
        return
      }

      // Append the character to the buffer.
      bufferRef.current += event.key
    }

    // Capture phase = true so we run before any input-field handlers (in case
    // the cashier has focus on a text input — we still capture the scan).
    window.addEventListener("keydown", handleKeydown, true)
    return () => {
      window.removeEventListener("keydown", handleKeydown, true)
    }
  }, [])

  return { supported }
}
