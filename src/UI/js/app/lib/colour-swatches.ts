// The colour picker of the editors, as in ShowTrak Server: a swatch per colour,
// the chosen one marked `selected`. Server's palette is fixed; Flow's is the
// show's own (Show Settings, Show Colours).
import { Safe } from '@showtrak/protocol/ui/html';
import type { ShowColourView } from '@showtrak/protocol/flow';

type PaletteColour = Pick<ShowColourView, 'Label' | 'Colour'>;

const Normalise = (Colour: string | null | undefined): string =>
  String(Colour ?? '')
    .trim()
    .toUpperCase();

/**
 * The colours to offer: the palette, and the current one first when it is not
 * in it (the palette changed since it was chosen), so opening an editor never
 * changes a colour by itself.
 */
export function ColourChoices(
  Palette: readonly PaletteColour[],
  Current: string | null
): PaletteColour[] {
  const Hex = Normalise(Current);
  const Known = !Hex || Palette.some((C) => Normalise(C.Colour) === Hex);
  return Known ? [...Palette] : [{ Label: `Current (${Hex})`, Colour: Hex }, ...Palette];
}

/** The colour a new item starts with: its usual one, or the palette's first if that has gone. */
export function NewItemColour(Palette: readonly PaletteColour[], Usual: string): string {
  const Known = Palette.some((C) => Normalise(C.Colour) === Normalise(Usual));
  return Known ? Usual : (Palette[0]?.Colour ?? Usual);
}

/** The swatches. With AllowNone, a "None" one comes first. */
export function SwatchesHtml(
  Palette: readonly PaletteColour[],
  Current: string | null,
  AllowNone = false
): string {
  const Hex = Normalise(Current);
  // Two palette entries can share a colour: only the first is marked.
  let Marked = false;
  const Swatch = (Label: string, Value: string, Class = '') => {
    const Selected = !Marked && Value === Hex;
    if (Selected) Marked = true;
    return `<button type="button" class="script-manager-swatch${Class}${Selected ? ' selected' : ''}" data-colour="${Safe(Value)}" title="${Safe(Label)}" aria-label="${Safe(Label)}" aria-pressed="${Selected}"${Value ? ` style="background:${Safe(Value)}"` : ''}></button>`;
  };
  return (
    (AllowNone ? Swatch('None', '', ' group-colour-none') : '') +
    ColourChoices(Palette, Current)
      .map((C) => Swatch(C.Label || Normalise(C.Colour), Normalise(C.Colour)))
      .join('')
  );
}

/** The options of a colour drop-down, for rows too small for swatches (milestones). */
export function ColourOptionsHtml(Palette: readonly PaletteColour[], Current: string): string {
  const Hex = Normalise(Current);
  return ColourChoices(Palette, Current)
    .map((C) => {
      const Value = Normalise(C.Colour);
      return `<option value="${Safe(Value)}"${Value === Hex ? ' selected' : ''}>${Safe(C.Label || Value)}</option>`;
    })
    .join('');
}

/** The chosen colour in `Container`: #RRGGBB, or null for "None" (or no choice). */
export function SelectedColour(Container: Element | null): string | null {
  return (
    Container?.querySelector('.script-manager-swatch.selected')?.getAttribute('data-colour') || null
  );
}

/** Let the swatches in `Container` be chosen. Wire once; they can be redrawn after. */
export function WireSwatches(Container: HTMLElement, OnChange?: (Colour: string | null) => void) {
  Container.addEventListener('click', (Event) => {
    const Chosen = (Event.target as Element).closest('.script-manager-swatch');
    if (!Chosen) return;
    for (const Swatch of Array.from(Container.querySelectorAll('.script-manager-swatch'))) {
      Swatch.classList.toggle('selected', Swatch === Chosen);
      Swatch.setAttribute('aria-pressed', String(Swatch === Chosen));
    }
    OnChange?.(SelectedColour(Container));
  });
}
