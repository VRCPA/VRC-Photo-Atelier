import { Label, NumberField, Slider } from '@heroui/react';

/** Compact HeroUI controls shared by page and divider properties. */
export function ComicNumberSlider({ label, value, min, max, step = 1, unit = 'px', onChange, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (value: number) => void; onCommit: () => void;
}) {
  return <div className="comic-number-slider">
    <NumberField className="comic-number-field" aria-label={label} value={value} minValue={min} maxValue={max} step={step}
      formatOptions={{ maximumFractionDigits: step < 1 ? 1 : 0 }}
      onChange={next => { if (Number.isFinite(next)) { onChange(next); onCommit(); } }}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }}>
      <Label>{label}</Label>
      <NumberField.Group><NumberField.Input /><span className="comic-number-unit" aria-hidden>{unit}</span></NumberField.Group>
    </NumberField>
    <Slider className="comic-property-slider" aria-label={label} value={value} minValue={min} maxValue={max} step={step}
      onChange={next => onChange(typeof next === 'number' ? next : next[0])} onChangeEnd={onCommit}>
      <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
    </Slider>
  </div>;
}
