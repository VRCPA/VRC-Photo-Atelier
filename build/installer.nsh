!include "x64.nsh"
!macro customUnInstall
  ${If} ${RunningX64}
    ${DisableX64FSRedirection}
  ${EndIf}
  nsExec::Exec '"$SYSDIR\regsvr32.exe" /u /s "$INSTDIR\resources\vcam\vrcpa-vcam.dll"'
  Pop $0
  ${If} ${RunningX64}
    ${EnableX64FSRedirection}
  ${EndIf}
!macroend
