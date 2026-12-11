import { Component, computed, input, signal } from "@angular/core"
import { battleSpriteSources } from "../../../domain/pokesmith/battle-sprites"

@Component({
  selector: "app-battle-sprite",
  template: `
    @if (source(); as src) {
      <img [src]="src" [alt]="name()" decoding="async" draggable="false" referrerpolicy="no-referrer" (error)="onError($event)" />
    } @else {
      <span class="sprite-unavailable" aria-label="Sprite unavailable">{{ name().slice(0, 2) }}</span>
    }
  `,
  host: { class: "battle-render", "[class.still-render]": "still()" }
})
export class BattleSpriteComponent {
  name = input.required<string>()
  back = input(false)
  animated = input(true)
  private failed = signal<string[]>([])
  source = computed(() => battleSpriteSources(this.name(), this.back(), this.animated()).find(src => !this.failed().includes(src)))
  still = computed(() => !this.source()?.startsWith("https:"))
  onError(event: Event): void {
    const image = event.target as HTMLImageElement
    const src = this.source()
    if (src && image.src.endsWith(src)) this.failed.update(failed => [...failed, src])
  }
}
