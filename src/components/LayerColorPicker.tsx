import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ColorArea,
  ColorField,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  Label,
  parseColor,
  type ColorValue,
} from '@heroui/react';

export interface LayerColorPickerProps {
  label: string;
  value: string;
  isDisabled?: boolean;
  onChange: (hex: string) => void;
  onCommit: () => void;
}

function safeParseHex(hex: string): ColorValue {
  try {
    return parseColor(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ffffff').toFormat('hsb');
  } catch {
    return parseColor('#ffffff').toFormat('hsb');
  }
}

/**
 * HeroUI v3 ColorPicker with instant local thumb tracking and rAF-coalesced
 * propagation to the WebGL develop engine so dragging Hue/RGB/2D sliders stays
 * locked at 60fps even on high-resolution photos.
 */
export function LayerColorPicker({
  label,
  value,
  isDisabled = false,
  onChange,
  onCommit,
}: LayerColorPickerProps) {
  const [localColor, setLocalColor] = useState<ColorValue>(() => safeParseHex(value));
  const rafRef = useRef<number>(0);
  const pendingHexRef = useRef<string | null>(null);
  const lastEmittedRef = useRef<string>(value.toLowerCase());
  const dirtyRef = useRef<boolean>(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Sync external changes (undo, preset switch, reset palette) without fighting active drags.
  useEffect(() => {
    const norm = value.toLowerCase();
    if (norm === lastEmittedRef.current) return;
    lastEmittedRef.current = norm;
    setLocalColor(safeParseHex(value));
  }, [value]);

  const flushPending = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const hex = pendingHexRef.current;
    if (hex !== null) {
      pendingHexRef.current = null;
      if (hex !== lastEmittedRef.current) {
        lastEmittedRef.current = hex;
        onChangeRef.current(hex);
      }
    }
  }, []);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const handleColorChange = useCallback((next: ColorValue) => {
    setLocalColor(next);
    const hex = next.toString('hex').toLowerCase();
    dirtyRef.current = true;
    pendingHexRef.current = hex;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const latest = pendingHexRef.current;
        pendingHexRef.current = null;
        if (latest !== null && latest !== lastEmittedRef.current) {
          lastEmittedRef.current = latest;
          onChangeRef.current(latest);
        }
      });
    }
  }, []);

  const handleCommit = useCallback(() => {
    flushPending();
    if (dirtyRef.current) {
      dirtyRef.current = false;
      onCommit();
    }
  }, [flushPending, onCommit]);

  return (
    <div className="layer-color-item">
      <ColorPicker value={localColor} onChange={handleColorChange}>
        <ColorPicker.Trigger
          aria-label={label}
          isDisabled={isDisabled}
          className="layer-color-trigger"
        >
          <ColorSwatch color={localColor} size="md" className="layer-color-swatch" />
        </ColorPicker.Trigger>
        <ColorPicker.Popover
          placement="left"
          className="layer-color-popover"
          onOpenChange={(open) => {
            if (!open) handleCommit();
          }}
        >
          <ColorArea
            colorSpace="hsb"
            xChannel="saturation"
            yChannel="brightness"
            className="layer-color-area"
            onChangeEnd={handleCommit}
          >
            <ColorArea.Thumb />
          </ColorArea>

          <ColorSlider
            channel="hue"
            colorSpace="hsb"
            className="layer-color-slider"
            onChangeEnd={handleCommit}
          >
            <ColorSlider.Track>
              <ColorSlider.Thumb />
            </ColorSlider.Track>
          </ColorSlider>

          <div className="layer-color-rgb">
            {(['red', 'green', 'blue'] as const).map((channel) => (
              <ColorSlider
                key={channel}
                channel={channel}
                colorSpace="rgb"
                className="layer-color-rgb-slider"
                onChangeEnd={handleCommit}
              >
                <Label className="layer-color-rgb-label">{channel[0].toUpperCase()}</Label>
                <ColorSlider.Output className="layer-color-rgb-output mono" />
                <ColorSlider.Track>
                  <ColorSlider.Thumb />
                </ColorSlider.Track>
              </ColorSlider>
            ))}
          </div>

          <ColorField aria-label={`${label} HEX`} className="layer-color-hex">
            <ColorField.Group>
              <ColorField.Prefix>
                <ColorSwatch color={localColor} size="xs" />
              </ColorField.Prefix>
              <ColorField.Input onBlur={handleCommit} />
            </ColorField.Group>
          </ColorField>
        </ColorPicker.Popover>
      </ColorPicker>
      <span className="layer-color-label">{label}</span>
    </div>
  );
}
