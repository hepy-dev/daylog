import * as React from "react"

/**
 * Guard Enter submission against IME composition confirmation across Chromium and macOS WKWebView.
 * WKWebView can dispatch `compositionend` immediately before `keydown(Enter)` with `isComposing === false`.
 */
export function useImeGuard() {
  const composingRef = React.useRef(false)
  const lastCompositionEndRef = React.useRef(0)

  const onCompositionStart = React.useCallback(() => {
    composingRef.current = true
  }, [])

  const onCompositionEnd = React.useCallback(() => {
    composingRef.current = false
    lastCompositionEndRef.current = performance.now()
  }, [])

  const isImeKeyEvent = React.useCallback(
    (event: React.KeyboardEvent) =>
      composingRef.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      (event.key === "Enter" &&
        performance.now() - lastCompositionEndRef.current < 50),
    []
  )

  return {
    onCompositionStart,
    onCompositionEnd,
    isImeKeyEvent,
  }
}
