!include "x64.nsh"
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${If} ${RunningX64}
      ${DisableX64FSRedirection}
    ${EndIf}
    IfFileExists "$LOCALAPPDATA\VRC Photo Atelier\vcam\vrcpa-vcam.dll" 0 +3
      nsExec::Exec /TIMEOUT=5000 '"$SYSDIR\regsvr32.exe" /u /s "$LOCALAPPDATA\VRC Photo Atelier\vcam\vrcpa-vcam.dll"'
      Pop $0
    IfFileExists "$INSTDIR\resources\vcam\vrcpa-vcam.dll" 0 +3
      nsExec::Exec /TIMEOUT=5000 '"$SYSDIR\regsvr32.exe" /u /s "$INSTDIR\resources\vcam\vrcpa-vcam.dll"'
      Pop $0
    Delete "$LOCALAPPDATA\VRC Photo Atelier\vcam\vrcpa-vcam.dll"
    Delete "$LOCALAPPDATA\VRC Photo Atelier\vcam\vrcpa-vcam.old.*.dll"
    RMDir "$LOCALAPPDATA\VRC Photo Atelier\vcam"
    ${If} ${RunningX64}
      ${EnableX64FSRedirection}
    ${EndIf}
  ${endIf}
!macroend
