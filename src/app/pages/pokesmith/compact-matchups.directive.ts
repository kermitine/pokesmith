import { afterNextRender, DestroyRef, Directive, ElementRef, inject, signal } from "@angular/core"

@Directive({
  selector: "[appCompactMatchups]",
  exportAs: "compactMatchups",
  host: { "[class.matchups-overflow]": "overflowing()" }
})
export class CompactMatchupsDirective {
  readonly overflowing = signal(false)

  constructor() {
    const element = inject(ElementRef<HTMLElement>).nativeElement
    const destroyRef = inject(DestroyRef)
    afterNextRender(() => {
      const content = element.firstElementChild
      if (!content || typeof ResizeObserver === "undefined") return

      const observer = new ResizeObserver(() => {
        this.overflowing.set(content.getBoundingClientRect().height > element.getBoundingClientRect().height + 0.5)
      })
      observer.observe(element)
      observer.observe(content)
      destroyRef.onDestroy(() => observer.disconnect())
    })
  }
}
