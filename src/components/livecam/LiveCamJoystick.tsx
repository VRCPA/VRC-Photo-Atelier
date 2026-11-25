import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Move } from 'lucide-react';
import { joystickVector } from '../../livecam/poseMath';
import { Tip, TipTrigger } from '../ui';

const TRAVEL = 29;
const CENTER = { x: 0, y: 0 };

export function LiveCamJoystick({ disabled, label, onChange }: {
  disabled: boolean;
  label: string;
  onChange: (value: { x: number; y: number }) => void;
}) {
  const [knob, setKnob] = useState(CENTER);
  const [active, setActive] = useState(false);
  const pointer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  function move(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId) return;
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const value = joystickVector(event.clientX - left - width / 2, event.clientY - top - height / 2, TRAVEL);
    setKnob({ x: value.x * TRAVEL, y: -value.y * TRAVEL });
    onChangeRef.current(value);
  }

  function release() {
    if (pointer.current === null) return;
    pointer.current = null;
    setActive(false);
    setKnob(CENTER);
    onChangeRef.current(CENTER);
  }

  useEffect(() => { if (disabled) release(); }, [disabled]);
  useEffect(() => {
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      if (pointer.current !== null) onChangeRef.current(CENTER);
    };
  }, []);

  const releasePointer = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current === event.pointerId) release();
  };

  return (
    <Tip tip={label} placement="top">
      <TipTrigger
        as="div"
        className="livecam-joystick"
        role="group"
        tabIndex={-1}
        aria-label={label}
        aria-disabled={disabled}
        data-active={active || undefined}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0 || pointer.current !== null) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = event.pointerId;
          setActive(true);
          move(event);
        }}
        onPointerMove={move}
        onPointerUp={releasePointer}
        onPointerCancel={releasePointer}
        onLostPointerCapture={releasePointer}
      >
        <span className="livecam-joystick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}>
          <Move size={14} />
        </span>
      </TipTrigger>
    </Tip>
  );
}
