#include <node_api.h>
#include <windows.h>
#include <vector>
#include <string>
#include <cmath>
#include <stdexcept>
#include <delayimp.h>

// Resolve stable Node-API symbols from the current host (Node or Electron).
static FARPROC WINAPI hostLibrary(unsigned event, DelayLoadInfo* info) {
  if (event != dliNotePreLoadLibrary || _stricmp(info->szDll, "node.exe") != 0) return nullptr;
  HMODULE host = GetModuleHandleW(L"libnode.dll");
  return reinterpret_cast<FARPROC>(host ? host : GetModuleHandleW(nullptr));
}
decltype(__pfnDliNotifyHook2) __pfnDliNotifyHook2 = hostLibrary;

struct Bridge {
  HMODULE dll = nullptr;
  void* camera = nullptr;
  void* (__cdecl *create)(int,int,float) = nullptr;
  void (__cdecl *send)(void*,const void*) = nullptr;
  bool (__cdecl *connected)(void*) = nullptr;
  void (__cdecl *destroy)(void*) = nullptr;
  int width = 0, height = 0;
  std::wstring path;
  std::vector<unsigned char> bgr;
  void stop() { if (camera) destroy(camera); camera = nullptr; width = height = 0; std::vector<unsigned char>().swap(bgr); }
  void unload() { stop(); if (dll) FreeLibrary(dll); dll = nullptr; }
  void load(const std::wstring& nextPath) {
    if (dll && path == nextPath) return;
    unload();
    dll=LoadLibraryExW(nextPath.c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(!dll) throw std::runtime_error("Cannot load vrcpa-vcam.dll, Windows error " + std::to_string(GetLastError()));
    create=reinterpret_cast<decltype(create)>(GetProcAddress(dll,"scCreateCamera"));
    send=reinterpret_cast<decltype(send)>(GetProcAddress(dll,"scSendFrame"));
    connected=reinterpret_cast<decltype(connected)>(GetProcAddress(dll,"scIsConnected"));
    destroy=reinterpret_cast<decltype(destroy)>(GetProcAddress(dll,"scDeleteCamera"));
    if(!create||!send||!connected||!destroy) { FreeLibrary(dll); dll=nullptr; throw std::runtime_error("Missing softcam exports"); }
    path=nextPath;
  }
  ~Bridge() { unload(); }
};
static napi_value boolValue(napi_env e, bool b) { napi_value v; napi_get_boolean(e,b,&v); return v; }
static napi_value undefined(napi_env e) { napi_value v; napi_get_undefined(e,&v); return v; }
static int number(napi_env e, napi_value v) {
  double n;
  if (!v || napi_get_value_double(e,v,&n) != napi_ok || !std::isfinite(n) || n != std::floor(n) || n < 1 || n > 3840) throw std::runtime_error("Expected a positive integer");
  return static_cast<int>(n);
}
template<int Op> static napi_value call(napi_env e, napi_callback_info info) {
  size_t argc=3; napi_value a[3]{}; void* data;
  napi_get_cb_info(e,info,&argc,a,nullptr,&data); auto& b=*static_cast<Bridge*>(data);
  try {
    if constexpr (Op == 0) {
      size_t len=0;
      if (!a[0] || napi_get_value_string_utf16(e,a[0],nullptr,0,&len)!=napi_ok) throw std::runtime_error("init requires an absolute DLL path");
      std::vector<char16_t> text(len+1); napi_get_value_string_utf16(e,a[0],text.data(),text.size(),&len);
      std::wstring path(reinterpret_cast<wchar_t*>(text.data()),len);
      if (path.size()<3 || path.find(L'\0')!=std::wstring::npos || !(path[1]==L':' || path.substr(0,2)==L"\\\\")) throw std::runtime_error("DLL path must be absolute");
      b.load(path); return undefined(e);
    }
    if constexpr (Op == 1) {
      int w=number(e,a[0]), h=number(e,a[1]), fps=number(e,a[2]);
      if(w<64||h<64||w%2||h%2||fps>120) throw std::runtime_error("Invalid camera dimensions or fps");
      if(!b.dll && !b.path.empty()) b.load(b.path);
      if(!b.dll) throw std::runtime_error("Call init before start");
      b.stop(); b.bgr.resize(size_t(w)*h*3); b.camera=b.create(w,h,float(fps));
      if(!b.camera) { b.stop(); return boolValue(e,false); }
      b.width=w; b.height=h; return boolValue(e,true);
    }
    if constexpr (Op == 2) {
      bool isBuffer=false; void* bytes=nullptr; size_t len=0;
      int w=number(e,a[1]),h=number(e,a[2]);
      if(!a[0] || napi_is_buffer(e,a[0],&isBuffer)!=napi_ok || !isBuffer || napi_get_buffer_info(e,a[0],&bytes,&len)!=napi_ok || !b.camera || w!=b.width || h!=b.height || len!=size_t(w)*h*4) throw std::runtime_error("Frame must be an exact RGBA Buffer matching the active camera");
      auto src=static_cast<unsigned char*>(bytes);
      // softcam FrameBuffer::transferToDIB flips rows itself: send top-to-bottom BGR24.
      for(size_t i=0,j=0;i<len;i+=4,j+=3) { b.bgr[j]=src[i+2]; b.bgr[j+1]=src[i+1]; b.bgr[j+2]=src[i]; }
      b.send(b.camera,b.bgr.data()); return boolValue(e,true);
    }
    if constexpr (Op == 3) return boolValue(e,b.camera && b.connected(b.camera));
    if constexpr (Op == 4) { b.unload(); return undefined(e); }
  } catch(const std::exception& ex) { napi_throw_error(e,nullptr,ex.what()); }
  return nullptr;
}
static napi_value init(napi_env e,napi_value exports) {
  auto b=new Bridge();
  napi_add_env_cleanup_hook(e,[](void* p){delete static_cast<Bridge*>(p);},b);
  napi_property_descriptor props[]={
    {"init",nullptr,call<0>,nullptr,nullptr,nullptr,napi_default,b},
    {"start",nullptr,call<1>,nullptr,nullptr,nullptr,napi_default,b},
    {"sendRgbaFrame",nullptr,call<2>,nullptr,nullptr,nullptr,napi_default,b},
    {"isConnected",nullptr,call<3>,nullptr,nullptr,nullptr,napi_default,b},
    {"stop",nullptr,call<4>,nullptr,nullptr,nullptr,napi_default,b}
  };
  napi_define_properties(e,exports,5,props); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME,init)
