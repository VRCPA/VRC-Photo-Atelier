/// <reference types="vite/client" />

declare module 'virtual:mit-packages' {
  export interface MitPackageInfo {
    readonly name: string;
    readonly version: string;
    readonly license: 'MIT';
    readonly url: string | null;
    readonly copyright: string | null;
  }
  const packages: readonly MitPackageInfo[];
  export default packages;
}
