import WebKit

/// The web view, which also tells the page when fingers come down on the trackpad and when they lift: a page hears how
/// far they scroll and not that, and a swipe counts when they lift (web/src/lib/swipe.ts).
final class PageView: WKWebView {
  override func scrollWheel(with event: NSEvent) {
    if !event.phase.isDisjoint(with: [.mayBegin, .began]) { say("down") }
    super.scrollWheel(with: event)
    if !event.phase.isDisjoint(with: [.ended, .cancelled]) { say("up") }
  }

  private func say(_ fingers: String) {
    evaluateJavaScript("window.dispatchEvent(new CustomEvent('qr-fingers', { detail: '\(fingers)' }))")
  }
}
