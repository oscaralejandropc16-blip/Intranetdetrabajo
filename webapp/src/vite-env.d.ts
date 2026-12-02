/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

declare module 'mammoth' {
  export interface MammothConvertResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<MammothConvertResult>;
  const mammothDefault: { convertToHtml: typeof convertToHtml };
  export default mammothDefault;
}
