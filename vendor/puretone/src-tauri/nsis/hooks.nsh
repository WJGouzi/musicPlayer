; MELUNE v2.8.1-beta.2 NSIS Installer Hooks
; 1. Uses the rounded-rectangle squircle icon for the Setup & Uninstaller executables.
; 2. Binds Desktop / Start Menu shortcuts & registry DisplayIcon to a fresh cache-busting
;    `melune-squircle-v281.ico` resource so Windows Explorer never serves stale circular cache.
; 3. Notifies Shell32 (`SHCNE_ASSOCCHANGED`) + `ie4uinit.exe -show` to flush IconCache immediately.

!define MUI_ICON "${TAURIDIR}\icons\icon.ico"
!define MUI_UNICON "${TAURIDIR}\icons\icon.ico"

!macro NSIS_HOOK_PREFINISHPAGE
  Function MeluneCreateDesktopShortcutWithSquircle
    Call CreateOrUpdateDesktopShortcut
    ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\melune-squircle-v281.ico" 0
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
    nsExec::ExecToLog '"$SYSDIR\ie4uinit.exe" -show'
  FunctionEnd
  !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION MeluneCreateDesktopShortcutWithSquircle
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\melune-squircle-v281.ico$\""
  WriteRegStr SHCTX "Software\Classes\melune\DefaultIcon" "" "$\"$INSTDIR\melune-squircle-v281.ico$\",0"

  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\melune-squircle-v281.ico" 0
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}

  ${If} $AppStartMenuFolder != ""
    ${If} ${FileExists} "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\melune-squircle-v281.ico" 0
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\melune-squircle-v281.ico" 0
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  nsExec::ExecToLog '"$SYSDIR\ie4uinit.exe" -show'
!macroend
