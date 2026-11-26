// Test-only read of our isolated sender buffer. Never registers a device.
#include <windows.h>
#include <cstdint>
#include <cstdio>
int main() {
  HANDLE h=OpenFileMappingA(FILE_MAP_READ,FALSE,"VRCPA_VCam_Shm_v1/SharedMemory");
  if(!h) return 1;
  auto p=static_cast<const uint8_t*>(MapViewOfFile(h,FILE_MAP_READ,0,0,0));
  if(!p) { CloseHandle(h); return 2; }
  const uint32_t offset=*reinterpret_cast<const uint32_t*>(p);
  const uint16_t w=*reinterpret_cast<const uint16_t*>(p+4), height=*reinterpret_cast<const uint16_t*>(p+6);
  const auto top=p+offset, bottom=top+size_t(w)*(height-1)*3;
  // Top red, bottom blue: BGR bytes and top-to-bottom sender row order.
  bool ok=top[0]==0 && top[1]==0 && top[2]==255 && bottom[0]==255 && bottom[1]==0 && bottom[2]==0;
  UnmapViewOfFile(p); CloseHandle(h);
  if(ok) std::puts("BGR channel and top-to-bottom row checks passed");
  return ok ? 0 : 3;
}
