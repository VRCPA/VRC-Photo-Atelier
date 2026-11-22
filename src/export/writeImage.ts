import { vrcpa, type ExportWriteResult } from '../workspace/bridge';

/** 受限的保存流程（界面与 MCP 共用）；调用方从不传入文件系统路径 */
export async function writeImageFile(
  blob: Blob, filename: string, location: 'ask' | 'workspace',
): Promise<ExportWriteResult | { status: 'downloaded'; name: string }> {
  if (vrcpa) return vrcpa.writeExport({ name: filename, data: await blob.arrayBuffer(), location, customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { status: 'downloaded', name: filename };
}

/** 复制图片到剪贴板（blob 应为 PNG）；成功返回 true */
export async function copyImageBlob(blob: Blob): Promise<boolean> {
  try {
    if (vrcpa) return await vrcpa.copyImage(await blob.arrayBuffer());
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    return true;
  } catch {
    return false;
  }
}
