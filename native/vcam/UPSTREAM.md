Vendored from https://github.com/tshino/softcam at fa38d892bd931b761588f9b7641ba49f006953f0
MIT: see licenses/softcam-LICENSE.txt. BaseClasses retains its Microsoft MIT headers.
Changes: isolated CLSID, display name and shared object names; inactive sender placeholder is black instead of a dimmed previous image. DirectShow timing and format negotiation are unchanged. Sender input is top-to-bottom BGR24 (FrameBuffer::transferToDIB flips rows for DIB).
