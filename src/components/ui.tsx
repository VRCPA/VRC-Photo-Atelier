/**
 * 基于 HeroUI v3 的通用界面组件（提示、图标按钮、分段控件、折叠面板、表单行）
 */
import React from 'react';
import {
  Button,
  Description,
  Label,
  ListBox,
  NumberField,
  Select,
  Slider,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
} from '@heroui/react';
import type { Key } from '@heroui/react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import type { GuideAnchorId } from '../guide/anchors';

type Placement = 'top' | 'bottom' | 'left' | 'right';

/** 悬停提示。使用 HeroUI/React Aria 的控件，或用 TipTrigger 接入原生元素。 */
export const Tip: React.FC<{ tip?: React.ReactNode; placement?: Placement; children: React.ReactElement }> = ({
  tip,
  placement = 'bottom',
  children,
}) => {
  if (!tip) return children;
  return (
    <Tooltip delay={550} closeDelay={0}>
      {children}
      <Tooltip.Content placement={placement} className="vrcpa-tooltip">
        {tip}
      </Tooltip.Content>
    </Tooltip>
  );
};

type TipTriggerTag = 'button' | 'div' | 'li';

/** 保留控件现有样式和拖拽、长按等事件，并接入 HeroUI Tooltip。 */
export function TipTrigger<Tag extends TipTriggerTag>({
  as, className, ...props
}: { as: Tag } & React.ComponentPropsWithoutRef<Tag>) {
  const domProps = props as React.HTMLAttributes<HTMLElement>;
  return (
    <Tooltip.Trigger
      {...domProps}
      role={domProps.role}
      render={(triggerProps) => React.createElement(as, { ...triggerProps, className })}
    />
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'outline' | 'danger' | 'danger-soft';

export interface IconButtonProps {
  icon: React.ReactNode;
  tip?: React.ReactNode;
  label: string;
  onPress?: () => void;
  isActive?: boolean;
  isDisabled?: boolean;
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  className?: string;
  placement?: Placement;
}

/** 仅图标按钮（带无障碍名称与悬停提示） */
export const IconButton: React.FC<IconButtonProps> = ({
  icon,
  tip,
  label,
  onPress,
  isActive,
  isDisabled,
  variant = 'ghost',
  size = 'sm',
  className = '',
  placement,
}) => (
  <Tip tip={tip ?? label} placement={placement}>
    <Button
      isIconOnly
      size={size}
      variant={variant}
      aria-label={label}
      aria-pressed={isActive === undefined ? undefined : isActive}
      isDisabled={isDisabled}
      onPress={onPress}
      className={`vrcpa-icon-btn ${isActive ? 'is-active' : ''} ${className}`}
    >
      {icon}
    </Button>
  </Tip>
);

export interface SegmentOption<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  tip?: string;
  /** 无障碍名称（label 不是纯文本时使用） */
  ariaLabel?: string;
  style?: React.CSSProperties;
}

/** 单选分段控件（HeroUI ToggleButtonGroup） */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = 'sm',
  fullWidth = true,
  isDisabled,
  className = '',
  guideId,
}: {
  value: T | null;
  onChange: (v: T) => void;
  options: Array<SegmentOption<T>>;
  ariaLabel: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  isDisabled?: boolean;
  className?: string;
  guideId?: GuideAnchorId;
}) {
  return (
    <ToggleButtonGroup
      data-guide={guideId}
      aria-label={ariaLabel}
      selectionMode="single"
      disallowEmptySelection={value !== null}
      selectedKeys={value === null ? new Set<Key>() : new Set<Key>([value])}
      onSelectionChange={(keys) => {
        const k = [...keys][0];
        if (k !== undefined) onChange(String(k) as T);
      }}
      size={size}
      fullWidth={fullWidth}
      isDisabled={isDisabled}
      className={`vrcpa-segmented ${className}`}
    >
      {options.map((o) => {
        const btn = (
          <ToggleButton key={o.id} id={o.id} aria-label={o.ariaLabel} style={o.style} className="vrcpa-segment">
            {o.icon}
            {o.label}
          </ToggleButton>
        );
        return o.tip ? (
          <Tip key={o.id} tip={o.tip}>
            {btn}
          </Tip>
        ) : (
          btn
        );
      })}
    </ToggleButtonGroup>
  );
}

/** 可折叠的面板分区（Lightroom 式面板） */
export const PanelSection: React.FC<{
  title: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  open?: boolean;
  onToggle?: () => void;
  onReset?: () => void;
  resetLabel?: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  guideId?: GuideAnchorId;
}> = ({ title, icon, badge, open = true, onToggle, onReset, resetLabel, action, children, className = '', bodyClassName = '', guideId }) => (
  <section className={`panel-section ${open ? 'is-open' : ''} ${className}`.trim()} data-guide={guideId}>
    <header className="panel-section-header">
      {onToggle ? (
        <button type="button" className="panel-section-toggle" aria-expanded={open} onClick={onToggle}>
          {icon}
          <span className="panel-section-title">{title}</span>
          {badge}
        </button>
      ) : (
        <div className="panel-section-toggle is-static">
          {icon}
          <span className="panel-section-title">{title}</span>
          {badge}
        </div>
      )}
      <div className="panel-section-actions">
        {action}
        {onReset && (
          <IconButton icon={<RotateCcw size={13} />} label={resetLabel ?? 'Reset'} onPress={onReset} className="panel-reset-btn" />
        )}
        {onToggle && (
          <button type="button" className="panel-chevron-btn" tabIndex={-1} aria-hidden onClick={onToggle}>
            <ChevronRight size={14} className="panel-chevron" />
          </button>
        )}
      </div>
    </header>
    {children && (
      <div className="panel-section-collapse" inert={!open ? true : undefined} aria-hidden={!open}>
        <div className={`panel-section-body ${bodyClassName}`.trim()}>{children}</div>
      </div>
    )}
  </section>
);

/**
 * 环境背景：当前照片的缩略图经强模糊后铺满窗口，半透明面板透出它的色彩。
 * 模糊在静态图层上只做一次，面板不使用 backdrop-filter，拖动滑块时不增加 GPU 开销。
 */
export const AmbientBackdrop: React.FC<{ src: string | null }> = ({ src }) => (
  <div className="ambient-backdrop" aria-hidden>
    {src && <img key={src} src={src} alt="" decoding="async" className="ambient-img" />}
  </div>
);

/** 分区内的小标题 */
export const SubTitle: React.FC<{ children: React.ReactNode; action?: React.ReactNode }> = ({ children, action }) => (
  <div className="panel-subtitle">
    <span>{children}</span>
    {action}
  </div>
);

/** 设置项：标题 + 说明 + 右侧控件 */
export const SettingRow: React.FC<{
  label: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  disabled?: boolean;
}> = ({ label, description, children, disabled }) => (
  <div className={`setting-row ${disabled ? 'is-disabled' : ''}`}>
    <div className="setting-row-text">
      <div className="setting-row-label">{label}</div>
      {description && <div className="setting-row-desc">{description}</div>}
    </div>
    <div className="setting-row-control">{children}</div>
  </div>
);

/** 开关（HeroUI Switch） */
export const Toggle: React.FC<{
  isSelected: boolean;
  onChange: (v: boolean) => void;
  label?: React.ReactNode;
  ariaLabel?: string;
  isDisabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
}> = ({ isSelected, onChange, label, ariaLabel, isDisabled, size = 'sm' }) => (
  <Switch isSelected={isSelected} onChange={onChange} isDisabled={isDisabled} size={size} aria-label={ariaLabel} className="vrcpa-switch">
    <Switch.Content>
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
      {label}
    </Switch.Content>
  </Switch>
);

/** 下拉选择（HeroUI Select） */
export function SelectField<T extends string | number>({
  label,
  value,
  onChange,
  options,
  description,
  isDisabled,
  className = '',
  ariaLabel,
}: {
  label?: React.ReactNode;
  value: T;
  onChange: (v: T) => void;
  options: Array<{ id: T; label: string }>;
  description?: React.ReactNode;
  isDisabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <Select
      className={`vrcpa-select ${className}`}
      value={String(value)}
      aria-label={ariaLabel}
      isDisabled={isDisabled}
      onChange={(k) => {
        if (k === null || k === undefined) return;
        const hit = options.find((o) => String(o.id) === String(k));
        if (hit) onChange(hit.id);
      }}
    >
      {label && <Label>{label}</Label>}
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      {description && <Description>{description}</Description>}
      <Select.Popover>
        <ListBox>
          {options.map((o) => (
            <ListBox.Item key={String(o.id)} id={String(o.id)} textValue={o.label}>
              {o.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

/** 带数值输入框的紧凑型 HeroUI 滑块（漫画、纪念边框等共用） */
export function NumberSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'px',
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
  onCommit?: () => void;
}) {
  const commit = onCommit ?? (() => {});
  return (
    <div className="comic-number-slider">
      <NumberField
        className="comic-number-field"
        aria-label={label}
        value={value}
        minValue={min}
        maxValue={max}
        step={step}
        formatOptions={{ maximumFractionDigits: step < 1 ? 1 : 0 }}
        onChange={next => { if (Number.isFinite(next)) { onChange(next); commit(); } }}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            (event.target as HTMLInputElement).blur();
          }
        }}
      >
        <Label>{label}</Label>
        <NumberField.Group>
          <NumberField.Input />
          <span className="comic-number-unit" aria-hidden>{unit}</span>
        </NumberField.Group>
      </NumberField>
      <Slider
        className="comic-property-slider"
        aria-label={label}
        value={value}
        minValue={min}
        maxValue={max}
        step={step}
        onChange={next => onChange(typeof next === 'number' ? next : next[0])}
        onChangeEnd={commit}
      >
        <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
      </Slider>
    </div>
  );
}
