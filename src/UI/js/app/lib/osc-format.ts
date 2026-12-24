// OSC reference formatting (ShowTrak Server's formatRoutePath), pure for the
// tests.
import { Safe } from '@showtrak/protocol/ui/html';

/** An OSC path as HTML, with each ":param" shown as a highlighted [param]. */
export function FormatRoutePath(PathValue: string | undefined): string {
  let Html = '';
  for (const Segment of String(PathValue || '')
    .split('/')
    .filter((S) => S.length > 0)) {
    Html += '<span>/</span>';
    Html += Segment.startsWith(':')
      ? `<span class="text-info">[${Safe(Segment.substring(1))}]</span>`
      : `<span>${Safe(Segment)}</span>`;
  }
  return Html || '<span>/</span>';
}
