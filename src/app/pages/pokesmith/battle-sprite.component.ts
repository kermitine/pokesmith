import { Component, computed, input, signal } from "@angular/core"
import { battleSpriteSources } from "../../../domain/pokesmith/battle-sprites"

@Component({
  selector: "app-battle-sprite",
  template: `
    @if (source(); as src) {
      <img [src]="src" [alt]="alt()" decoding="async" draggable="false" referrerpolicy="no-referrer" (error)="onError($event)" />
    } @else if (!decorative()) {
      <span class="sprite-unavailable" aria-label="Sprite unavailable">{{ name().slice(0, 2) }}</span>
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
  private failed = signal<string[]>([])
  alt = computed(() => {
    if (this.decorative()) return ""
    return this.shiny() ? `Shiny ${this.name()}` : this.name()
  })
  source = computed(() => battleSpriteSources(this.name(), this.back(), this.animated(), this.shiny()).find(src => !this.failed().includes(src)))
  onError(event: Event): void {
    const image = event.target as HTMLImageElement
    const src = this.source()
    if (src && image.src.endsWith(src)) this.failed.update(failed => [...failed, src])
  }
}
