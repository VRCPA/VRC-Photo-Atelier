export function AppLogo({ className }: { className?: string }) {
  return <span className={className ? `brand-logo ${className}` : 'brand-logo'} aria-hidden="true" />;
}
