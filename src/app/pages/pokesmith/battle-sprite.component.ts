import { Component, computed, input, linkedSignal, signal } from "@angular/core"
import { battleSpriteSources } from "../../../domain/pokesmith/battle-sprites"

@Component({
  selector: "app-battle-sprite",
  template: `
    @let local = localSource();
    @let remote = remoteSource();
    @for (src of local ? [local] : []; track src) {
      <img [src]="src" [alt]="alt()" [style.display]="remoteReady() ? 'none' : null" decoding="async" draggable="false" (error)="markFailed(src)" />
    } @empty {
      @if (!remoteReady() && !decorative()) {
        <span class="sprite-unavailable" aria-label="Sprite unavailable">{{ name().slice(0, 2) }}</span>
      }
    }
    @for (src of remote ? [remote] : []; track src) {
      <img [src]="src" [alt]="alt()" [style.display]="remoteReady() ? null : 'none'" decoding="async" draggable="false" referrerpolicy="no-referrer" (load)="markReady(src)" (error)="markFailed(src)" />
    }
  `,
  styles: [":host(:not(.battle-render)) { display: contents; }"]
})
export class BattleSpriteComponent {
  name = input.required<string>()
  back = input(false)
  animated = input(true)
  shiny = input(false)
  decorative = input(false)
  private failed = signal<ReadonlySet<string>>(new Set())
  private sources = computed(() => battleSpriteSources(this.name(), this.back(), this.animated(), this.shiny()))
  localSource = computed(() => {
    const src = this.sources().at(-1)
    return src && !this.failed().has(src) ? src : undefined
  })
  remoteSource = computed(() => this.sources().slice(0, -1).find(src => !this.failed().has(src)))
  remoteReady = linkedSignal({ source: this.remoteSource, computation: () => false })
  alt = computed(() => {
    if (this.decorative()) return ""
    return this.shiny() ? `Shiny ${this.name()}` : this.name()
  })
  markReady(src: string): void {
    if (this.remoteSource() === src) this.remoteReady.set(true)
  }
  markFailed(src: string): void {
    this.failed.update(failed => new Set([...failed, src]))
  }
}
